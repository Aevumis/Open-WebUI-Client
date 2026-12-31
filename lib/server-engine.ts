import NetInfo from "@react-native-community/netinfo";
import {
  OUTBOX_POLL_INTERVAL,
  PAGE_LOAD_GRACE_MS,
  PROBE_INTERVAL_OFFLINE,
  PROBE_INTERVAL_ONLINE,
  SYNC_INTERVAL,
  SYNC_RETRY_INTERVAL,
} from "./constants";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";
import { askForNotifications } from "./notifications";
import { countOutbox, drain, enqueue } from "./outbox";
import { probeServer } from "./reachability";
import { getSettings } from "./settings";
import { getLastSyncTime, syncServer, type SyncProgress, type SyncResult } from "./sync";
import {
  endNativeAccess,
  hasNativeAccess,
  requestSession,
  supportsAppSessions,
  type SessionRequest,
} from "./session";
import { STORAGE_KEYS } from "./storage-keys";
import { getStorageJSON, setStorageJSON } from "./storage-utils";
import { getToken, setToken } from "./tokens";
import { getTransport } from "./transport";
import { OutboxBody } from "./types";
import { safeGetHost } from "./url-utils";

export type EngineState = {
  connection: "checking" | "online" | "offline";
  sync:
    | { status: "idle" }
    | { status: "syncing"; progress: SyncProgress | null }
    | { status: "partial"; failed: number }
    | { status: "error"; error: string };
  lastSyncAt: number | null;
  /** The server needs a sign-in before we can sync or send. */
  needsSignIn: boolean;
  /** Offer to let the app work while it is closed. The server supports it, but wasn't asked yet. */
  offerBackground: boolean;
  pending: number;
  failed: number;
};

export type EngineEvent = { type: "sent"; count: number } | { type: "sendFailed"; count: number };

/**
 * Owns everything that happens in the background for one server: whether it is reachable, keeping
 * the offline copy fresh, and sending queued messages. Screens only read its state and call it.
 */
export class ServerEngine {
  private state: EngineState = {
    connection: "checking",
    sync: { status: "idle" },
    lastSyncAt: null,
    needsSignIn: false,
    offerBackground: false,
    pending: 0,
    failed: 0,
  };
  private listeners = new Set<() => void>();
  private eventListeners = new Set<(e: EngineEvent) => void>();
  private users = 0;
  private stopNetInfo: (() => void) | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private outboxTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  /** Set while the page is loading. */
  private pageTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private probing: Promise<void> | null = null;
  private syncing: Promise<SyncResult> | null = null;

  constructor(
    readonly baseUrl: string,
    readonly host: string
  ) {}

  getState = (): EngineState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  onEvent(fn: (e: EngineEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private emit(e: EngineEvent) {
    this.eventListeners.forEach((fn) => fn(e));
  }

  /** Keeps the engine running until the returned function is called. */
  start(): () => void {
    if (this.users++ === 0) {
      // Forget an earlier "online", so that the first answer counts as coming back and catches up.
      if (this.state.connection === "online") this.set({ connection: "checking" });
      void this.refresh();
      this.stopNetInfo = NetInfo.addEventListener((net) => {
        // No network at all is certain; anything else needs the server's own answer.
        if (net.isConnected === false) this.setConnection("offline");
        else void this.checkConnection();
      });
      void this.checkConnection();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.users > 0) return;
      this.stopNetInfo?.();
      this.stopNetInfo = null;
      this.stopTimers();
    };
  }

  /** Re-reads stored counts, e.g. after the outbox screen changed something. */
  async refresh(): Promise<void> {
    const [{ pending, failed }, lastSyncAt] = await Promise.all([
      countOutbox(this.host),
      getLastSyncTime(this.host),
    ]);
    this.set({ pending, failed, lastSyncAt });
  }

  checkConnection(): Promise<void> {
    this.probing ??= (async () => {
      const { reachable } = await probeServer(this.baseUrl);
      this.probing = null;
      this.setConnection(reachable ? "online" : "offline");
    })();
    return this.probing;
  }

  private setConnection(connection: "online" | "offline") {
    const cameOnline = connection === "online" && this.state.connection !== "online";
    if (connection !== this.state.connection) this.set({ connection });
    if (!this.active) return;
    if (this.probeTimer) clearTimeout(this.probeTimer);
    this.probeTimer = setTimeout(
      () => void this.checkConnection(),
      connection === "online" ? PROBE_INTERVAL_ONLINE : PROBE_INTERVAL_OFFLINE
    );
    if (cameOnline) this.catchUp();
  }

  private catchUp() {
    void this.drainNow();
    // The page is what the user is waiting for, so don't compete with it.
    if (!this.pageTimer) void this.autoSync();
  }

  /** The WebView started loading the site. Sync waits until it is done, but not for ever. */
  pageLoading() {
    this.pageDone(false);
    this.pageTimer = setTimeout(() => this.pageDone(), PAGE_LOAD_GRACE_MS);
  }

  /** The page has loaded, or won't. */
  pageDone(sync = true) {
    if (!this.pageTimer) return;
    clearTimeout(this.pageTimer);
    this.pageTimer = null;
    if (sync && this.active && this.state.connection === "online") void this.autoSync();
  }

  private get active() {
    return this.users > 0 && !this.disposed;
  }

  /** The server was removed: stop, and save nothing more. */
  dispose() {
    this.disposed = true;
    this.stopTimers();
  }

  private stopTimers() {
    for (const t of [this.probeTimer, this.outboxTimer, this.syncTimer, this.pageTimer]) {
      if (t) clearTimeout(t);
    }
    this.probeTimer = this.outboxTimer = this.syncTimer = this.pageTimer = null;
  }

  /** The WebView has a signed-in page we can make requests through. */
  pageReady() {
    this.pageDone(false);
    this.set({ needsSignIn: false });
    if (this.state.connection === "online") this.catchUp();
    void this.checkBackgroundOffer();
  }

  /** The WebView is showing the sign-in page. */
  async pageSignedOut(): Promise<void> {
    this.pageDone();
    // The page's session can end before ours does.
    if (!(await hasNativeAccess(this.host))) this.set({ needsSignIn: true });
    this.set({ offerBackground: false });
  }

  /** The user signed out in the page, and expects that to apply to the whole app. */
  async userSignedOut(): Promise<void> {
    await endNativeAccess(this.baseUrl);
    this.set({ needsSignIn: true, offerBackground: false });
  }

  private async checkBackgroundOffer() {
    const offer =
      !(await hasNativeAccess(this.host)) &&
      !(await getStorageJSON(STORAGE_KEYS.backgroundDeclined(this.host), false)) &&
      (await supportsAppSessions(this.baseUrl));
    if (offer !== this.state.offerBackground) this.set({ offerBackground: offer });
  }

  async declineBackground(): Promise<void> {
    this.set({ offerBackground: false });
    await setStorageJSON(STORAGE_KEYS.backgroundDeclined(this.host), true);
  }

  /** Starts a session that works while the app is closed. The user approves it in the WebView. */
  async requestBackground(): Promise<SessionRequest> {
    const request = await requestSession(this.baseUrl);
    return {
      ...request,
      finish: async (url) => {
        await request.finish(url);
        this.set({ needsSignIn: false, offerBackground: false });
        void askForNotifications();
        if (this.state.connection === "online") this.catchUp();
      },
    };
  }

  async tokenCaptured(token: string): Promise<void> {
    if ((await getToken(this.host)) === token && !this.state.needsSignIn) return;
    await setToken(this.host, token);
    this.set({ needsSignIn: false });
    if (this.state.connection === "online") this.catchUp();
  }

  async queueMessage(chatId: string, body: OutboxBody): Promise<void> {
    await enqueue(this.host, { chatId, body });
    await this.refresh();
    // Otherwise we only send while the app is open, and there is nothing to announce.
    if (await hasNativeAccess(this.host)) void askForNotifications();
    // The page may have noticed the outage before we did.
    void this.checkConnection();
    this.scheduleDrain();
  }

  async drainNow(): Promise<void> {
    if (this.state.connection !== "online") return;
    try {
      const api = await getTransport(this.baseUrl);
      if (!api) return;
      const r = await drain(this.host, api);
      if (r.sent) this.emit({ type: "sent", count: r.sent });
      if (r.failed) this.emit({ type: "sendFailed", count: r.failed });
      if (r.stopped === "auth") await this.sessionRejected(api.kind);
      if (r.stopped === "offline") void this.checkConnection();
    } catch (e) {
      logWarn("outbox", "drain failed", { error: getErrorMessage(e) });
    } finally {
      await this.refresh();
      this.scheduleDrain();
    }
  }

  private scheduleDrain() {
    if (this.outboxTimer) clearTimeout(this.outboxTimer);
    this.outboxTimer = null;
    if (!this.active || this.state.pending === 0) return;
    this.outboxTimer = setTimeout(() => void this.drainNow(), OUTBOX_POLL_INTERVAL);
  }

  /** Syncs unless the user turned automatic saving off. */
  async autoSync(): Promise<void> {
    if ((await getSettings(this.host)).fullSyncOnLoad) await this.syncNow();
  }

  /** Updates the offline copy. Concurrent calls share one run. */
  syncNow(opts: { force?: boolean } = {}): Promise<SyncResult> {
    this.syncing ??= this.runSync(opts).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async runSync(opts: { force?: boolean }): Promise<SyncResult> {
    const api = await getTransport(this.baseUrl);
    if (!api) {
      return { ok: false, reason: "auth", error: "Open the server and sign in to sync" };
    }
    this.set({ sync: { status: "syncing", progress: null } });
    let result: SyncResult;
    try {
      result = await syncServer(this.baseUrl, this.host, api, {
        ...opts,
        isCancelled: () => this.disposed,
        onProgress: (progress) => this.set({ sync: { status: "syncing", progress } }),
      });
    } catch (e) {
      result = { ok: false, reason: "server", error: getErrorMessage(e) };
    }

    if (!result.ok) {
      this.set({ sync: { status: "error", error: result.error } });
      if (result.reason === "auth") await this.sessionRejected(api.kind);
      if (result.reason === "offline") void this.checkConnection();
    } else {
      this.set({
        needsSignIn: false,
        sync: result.failed ? { status: "partial", failed: result.failed } : { status: "idle" },
      });
      await this.refresh();
    }

    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = null;
    if (this.active) {
      const healthy = result.ok && result.failed === 0;
      this.syncTimer = setTimeout(
        () => {
          if (this.state.connection === "online") void this.autoSync();
        },
        healthy ? SYNC_INTERVAL : SYNC_RETRY_INTERVAL
      );
    }
    return result;
  }

  private async sessionRejected(kind: "native" | "page") {
    // The page's own session may outlive the token we captured from it, so try that before asking.
    if (kind === "native") {
      await endNativeAccess(this.baseUrl);
      // In the background no page can answer. The next start will try it.
      if (this.users === 0) return;
      if (await getTransport(this.baseUrl)) {
        // Deferred, because the sync or drain that called us is still finishing.
        setTimeout(() => this.catchUp(), 0);
        return;
      }
    }
    this.set({ needsSignIn: true });
  }
}

const engines = new Map<string, ServerEngine>();

/** The single engine for a server. */
export function getEngine(baseUrl: string): ServerEngine | null {
  const host = safeGetHost(baseUrl);
  if (!host) return null;
  let engine = engines.get(host);
  if (!engine || engine.baseUrl !== baseUrl) {
    engine = new ServerEngine(baseUrl, host);
    engines.set(host, engine);
  }
  return engine;
}

export function forgetEngine(host: string) {
  engines.get(host)?.dispose();
  engines.delete(host);
}
