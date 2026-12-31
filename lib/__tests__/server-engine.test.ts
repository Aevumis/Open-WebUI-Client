jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: () => () => {} },
}));

import { listOutbox } from "../outbox";
import { resetDbForTests } from "../db";
import { getCacheIndex } from "../cache";
import { ServerEngine, type EngineEvent } from "../server-engine";
import * as SecureStore from "expo-secure-store";
import { hasNativeAccess, resetSessionsForTests } from "../session";
import { getToken, setToken } from "../tokens";
import { registerPageTransport } from "../transport";
import { FakeServer } from "./fake-server";

const HOST = "chat.example.com";
const BASE = `https://${HOST}`;
const NOW = Math.floor(Date.now() / 1000);

let server: FakeServer;
let engine: ServerEngine;
let reachable: boolean;
let tokenValid: boolean;
let nativeCalls: string[];
let cleanup: (() => void)[];

const until = async (what: string, fn: () => unknown) => {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(engine.getState())}`);
};
const openPage = () => {
  cleanup.push(registerPageTransport(HOST, { ...server.transport(), kind: "page" }));
  engine.pageReady();
};
const chatIsSaved = async () => (await getCacheIndex()).some((c) => c.id === "c1");

beforeEach(async () => {
  await resetDbForTests();
  await setToken(HOST, "token");
  server = new FakeServer();
  server.addChat("c1", NOW, [{ id: "u1", role: "user", content: "hi", parentId: null }]);
  engine = new ServerEngine(BASE, HOST);
  reachable = true;
  tokenValid = true;
  nativeCalls = [];
  cleanup = [];
  global.fetch = jest.fn(async (url: string, init: any = {}) => {
    if (!reachable) throw new TypeError("Network request failed");
    const path = url.slice(BASE.length);
    if (path !== "/api/version") nativeCalls.push(path);
    const denied = !tokenValid && path !== "/api/version";
    const r = denied
      ? { status: 401, json: {} }
      : await server.transport().request(path, {
          method: init.method,
          body: init.body && JSON.parse(init.body),
        });
    return { status: r.status, ok: r.status < 400, text: async () => JSON.stringify(r.json) };
  }) as any;
});
afterEach(async () => {
  cleanup.forEach((fn) => fn());
  await until("the sync to stop", () => engine.getState().sync.status !== "syncing");
});

it("saves chats once the server answers", async () => {
  cleanup.push(engine.start());
  await until("the chat", chatIsSaved);
  await until("the end of the sync", () => engine.getState().sync.status === "idle");
  expect(engine.getState()).toMatchObject({ connection: "online", needsSignIn: false });
});

it("keeps a message while the server is down and sends it when it returns", async () => {
  const events: EngineEvent[] = [];
  engine.onEvent((e) => events.push(e));
  reachable = false;
  cleanup.push(engine.start());
  await until("offline", () => engine.getState().connection === "offline");
  await engine.queueMessage("c1", { uiText: "later" });
  expect(engine.getState().pending).toBe(1);

  await engine.checkConnection(); // Queueing started a check; let it finish.
  reachable = true;
  await engine.checkConnection();
  await until("delivery", () => events.length > 0);
  expect(events).toEqual([{ type: "sent", count: 1 }]);
  expect(server.userMessages("c1").at(-1).content).toBe("later");
  await until("an empty outbox", () => engine.getState().pending === 0);
});

it("continues through the page when the captured token has expired", async () => {
  tokenValid = false;
  cleanup.push(registerPageTransport(HOST, { ...server.transport(), kind: "page" }));
  cleanup.push(engine.start());
  await until("the chat", chatIsSaved);
  expect(await getToken(HOST)).toBeNull();
  await until("the end of the sync", () => engine.getState().sync.status === "idle");
  expect(engine.getState().needsSignIn).toBe(false);
});

it("asks for a sign-in when no session works, and recovers after it", async () => {
  tokenValid = false;
  cleanup.push(engine.start());
  await engine.queueMessage("c1", { uiText: "waiting" });
  await until("needsSignIn", () => engine.getState().needsSignIn);
  expect(await listOutbox(HOST)).toHaveLength(1);

  openPage();
  await until("delivery", async () => (await listOutbox(HOST)).length === 0);
  expect(engine.getState().needsSignIn).toBe(false);
});

it("does nothing in the background after it is released", async () => {
  engine.start()();
  await engine.checkConnection();
  await new Promise((r) => setTimeout(r, 50));
  expect(nativeCalls).toEqual([]);
});

it("lets the page load before it syncs", async () => {
  engine.pageLoading();
  cleanup.push(engine.start());
  await engine.checkConnection();
  await new Promise((r) => setTimeout(r, 50));
  expect(nativeCalls).toEqual([]);
  openPage();
  await until("the sync", chatIsSaved);
});

it("syncs without the page when it fails to load", async () => {
  engine.pageLoading();
  cleanup.push(engine.start());
  await engine.checkConnection();
  engine.pageDone();
  await until("the sync", chatIsSaved);
});

it("saves nothing once its server is removed", async () => {
  cleanup.push(engine.start());
  engine.dispose();
  await engine.syncNow();
  expect(await getCacheIndex()).toEqual([]);
});

it("catches up again each time the app is reopened", async () => {
  const stop = engine.start();
  await until("the first sync", chatIsSaved);
  await until("the end of the sync", () => engine.getState().sync.status === "idle");
  stop();
  server.addChat("c2", NOW + 10, [{ id: "u", role: "user", content: "new", parentId: null }]);
  cleanup.push(engine.start());
  await until("the new chat", async () => (await getCacheIndex()).some((c) => c.id === "c2"));
});

it("gives up a session that is refused right after renewal, and uses the page", async () => {
  const session = {
    id: "s",
    access: "a",
    accessExpiresAt: 9e9,
    refresh: "r",
    renewedAt: Date.now(),
  };
  await SecureStore.setItemAsync(`session.${HOST}`, JSON.stringify(session));
  resetSessionsForTests();
  tokenValid = false;
  cleanup.push(registerPageTransport(HOST, { ...server.transport(), kind: "page" }));
  cleanup.push(engine.start());
  await until("the chat", chatIsSaved);
  expect(await hasNativeAccess(HOST)).toBe(false);
});

it("stops all access when the user signs out in the page", async () => {
  await engine.userSignedOut();
  expect(await hasNativeAccess(HOST)).toBe(false);
  expect(engine.getState().needsSignIn).toBe(true);
});
