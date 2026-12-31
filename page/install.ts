/**
 * Runs inside the Open WebUI page. Bundled to a string by scripts/build-page-script.js and
 * injected by components/OpenWebUIView.tsx. Must not import anything from the native app except
 * types.
 *
 * Parts that depend on Open WebUI's markup: #chat-input, #send-message-button and /c/:id URLs.
 */
import type { PageConfig, PageMessage } from "../lib/bridge";

type PageApi = {
  setOnline(online: boolean): void;
  setDark(dark: boolean): void;
  request(id: string, path: string, method: string, body: string | null, timeoutMs: number): void;
  /** Puts text in the composer of this chat (null: a new one), without sending it. */
  compose(text: string, url: string, chatId: string | null): void;
  /** Adds files to the composer of this chat, without sending them. See attachScript. */
  attach(url: string, chatId: string | null): void;
  fileChunk(base64: string): void;
  fileEnd(name: string, type: string): void;
  filesEnd(): void;
  /** The app's answer to a savedChat message; null if it has no copy. */
  savedChat(id: string, data: unknown): void;
  /** Hands a file to the app, using the page's session. */
  download(url: string, filename: string): void;
};

declare global {
  interface Window {
    __owui?: PageApi;
    ReactNativeWebView?: { postMessage(data: string): void };
  }
}

const CHAT_ID = /^[0-9a-fA-F-]+$/;

export function install(config: PageConfig): void {
  // Sign-in providers load in the same WebView; never touch their pages.
  if (window.location.host !== config.host || window.__owui) return;

  const post = (message: PageMessage) => {
    window.ReactNativeWebView?.postMessage(JSON.stringify({ ...message, nonce: config.nonce }));
  };
  const guard = (part: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      post({ type: "log", event: `${part} failed`, detail: String(e) });
    }
  };
  const origFetch = window.fetch.bind(window);
  /** Requests made for the app, which must not be captured as if the site had made them. */
  const appRequests = new Set<string>();
  const savedChats = new Map<string, (data: unknown) => void>();
  let online = config.online;

  const setDark = installTheme(config.dark);
  window.__owui = {
    setOnline: (v) => {
      online = v;
    },
    setDark,
    savedChat: (id, data) => savedChats.get(id)?.(data),
    compose: (text, url, chatId) => compose(text, url, chatId, post),
    ...fileReceiver(post),
    download: (url, filename) => sendFile(window.fetch(url), filename, post),
    request: (id, path, method, body, timeoutMs) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const key = requestKey(path, body);
      appRequests.add(key);
      // The site's current fetch, not the original: from 0.14 it renews the session when needed.
      window
        .fetch(path, {
          method,
          credentials: "include",
          headers: { accept: "application/json", "content-type": "application/json" },
          signal: controller.signal,
          ...(body === null ? {} : { body }),
        })
        .then(async (res) =>
          post({ type: "apiResponse", id, status: res.status, body: await res.text() })
        )
        .catch((e) => post({ type: "apiResponse", id, status: 0, body: String(e) }))
        .finally(() => {
          clearTimeout(timer);
          appRequests.delete(key);
        });
    },
  };

  guard("online patch", patchOnLine);
  guard("auth capture", () => installAuthCapture(config.host, post));
  guard("fetch", () => installFetch(config.host, post, appRequests, savedChats));
  guard("send interception", () => installSendInterception(post, () => online));
  guard("links", () => installLinks(post));
  guard("downloads", () => installDownloads(origFetch, post));
  guard("cleanup", () => {
    // Again when leaving, because until the next page load a removed worker keeps storing files.
    const clean = () => void removeServiceWorker().catch(() => {});
    clean();
    window.addEventListener("pagehide", clean);
    document.addEventListener("visibilitychange", clean);
  });
  guard("version", () => void reportVersion(origFetch, post).catch(() => {}));
  guard("session watch", () => watchSession(post));
  post({ type: "installed" });
}

/**
 * Tells the app when the page is signed in and can make requests. Not simply on load: the site
 * may still be renewing its session, and people sign in and out without a page load.
 */
function watchSession(post: (m: PageMessage) => void) {
  const startedAt = Date.now();
  let last: "ready" | "signedOut" | null = null;
  setInterval(() => {
    const { pathname } = window.location;
    // Pages such as the approval of this app's session say nothing about the state.
    if (/\/auth\/./.test(pathname)) return;
    const signedOut = /\/auth\/?$/.test(pathname);
    if (last === "ready" && !signedOut) return; // Nothing to look for.
    const showsApp = !!document.querySelector("#chat-input, #sidebar");
    // Pages without either, such as a shared chat, count after a while.
    const now = signedOut
      ? "signedOut"
      : showsApp || Date.now() - startedAt > 10_000
        ? "ready"
        : null;
    if (now && now !== last) {
      last = now;
      post({ type: now });
    }
  }, 500);
}

/** The chat open in the page, or null on the new-chat screen. */
function currentChatId(): string | null {
  const id = window.location.pathname.match(/\/c\/([^/]+)/)?.[1];
  return id && CHAT_ID.test(id) ? id : null;
}

/** Keeps the site from refusing to send; we decide what is offline by asking the server. */
function patchOnLine() {
  Object.defineProperty(Object.getPrototypeOf(navigator), "onLine", {
    configurable: true,
    get: () => true,
  });
}

function installAuthCapture(host: string, post: (m: PageMessage) => void) {
  let last: string | null = null;
  const report = (token: string | null | undefined) => {
    if (!token || token === last) return;
    last = token;
    post({ type: "authToken", token });
  };
  // Only requests to this server: with direct connections the page also sends other
  // providers' API keys as Bearer tokens.
  const isOwn = (url: string) => {
    try {
      return new URL(url, window.location.href).host === host;
    } catch {
      return false;
    }
  };
  const fromHeader = (value: string | null | undefined) =>
    report(/^Bearer\s+(.+)$/i.exec(value ?? "")?.[1]);

  try {
    report(localStorage.getItem("token"));
  } catch {
    // Storage can be blocked; the header capture below still works.
  }

  const inner = window.fetch;
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
    try {
      const url = input instanceof Request ? input.url : String(input);
      if (isOwn(url)) {
        const headers = new Headers(
          init?.headers ?? (input instanceof Request ? input.headers : undefined)
        );
        fromHeader(headers.get("authorization"));
      }
    } catch {
      // Never let capture break the page's own request.
    }
    return inner.call(window, input as RequestInfo, init);
  };

  const urls = new WeakMap<XMLHttpRequest, string>();
  const { open, setRequestHeader } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: any[]) {
    urls.set(this, String(args[1]));
    return (open as any).apply(this, args);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (/^authorization$/i.test(name) && isOwn(urls.get(this) ?? "")) fromHeader(value);
    return setRequestHeader.call(this, name, value);
  };
}

const requestKey = (path: string, body: unknown) =>
  `${path} ${typeof body === "string" ? body : ""}`;

/**
 * Queues chat requests that never reached the server, copies opened chats to the cache, and opens
 * them from there when the server can't be reached.
 */
function installFetch(
  host: string,
  post: (m: PageMessage) => void,
  appRequests: Set<string>,
  savedChats: Map<string, (data: unknown) => void>
) {
  const inner = window.fetch;
  let asked = 0;
  const askForSavedChat = (chatId: string) =>
    new Promise<unknown>((resolve) => {
      const id = String(++asked);
      const settle = (data: unknown) => {
        clearTimeout(timer);
        savedChats.delete(id);
        resolve(data);
      };
      const timer = setTimeout(() => settle(null), 5000);
      savedChats.set(id, settle);
      post({ type: "savedChat", id, chatId });
    });
  /** The chat handed over last, because the site often fetches the same one repeatedly. */
  let captured = "";
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
    let url: URL | null = null;
    try {
      url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    } catch {
      // Let fetch report the invalid URL.
    }
    const isApp = !!url && appRequests.has(requestKey(url.pathname + url.search, init?.body));
    const own = url?.host === host && !isApp ? url : null;

    let res: Response;
    try {
      res = await inner.call(window, input as RequestInfo, init);
    } catch (e) {
      const aborted = (e as { name?: string } | null)?.name === "AbortError";
      if (!aborted && own && /^\/api\/(v1\/)?chat\/completions$/.test(own.pathname)) {
        queueRequest(init?.body, post);
      }
      const chatId = own?.pathname.match(/^\/api\/v1\/chats\/([0-9a-fA-F-]+)$/)?.[1];
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      if (!aborted && chatId && method.toUpperCase() === "GET") {
        const saved = await askForSavedChat(chatId);
        if (saved) {
          return new Response(JSON.stringify(saved), {
            headers: { "content-type": "application/json" },
          });
        }
      }
      throw e;
    }

    if (own && res.ok && own.pathname === "/api/v1/auths/signout") post({ type: "userSignedOut" });
    if (own && res.ok && /^\/api\/v1\/chats\/[0-9a-fA-F-]+$/.test(own.pathname)) {
      const href = own.origin + own.pathname;
      res
        .clone()
        .text()
        .then((text) => {
          if (text === captured) return;
          const data = JSON.parse(text);
          if (!data?.chat) return;
          captured = text;
          post({ type: "cacheResponse", url: href, data });
        })
        .catch(() => {});
    }
    return res;
  };
}

function queueRequest(rawBody: unknown, post: (m: PageMessage) => void) {
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(String(rawBody));
  } catch {
    return;
  }
  const chatId = typeof body.chat_id === "string" ? body.chat_id : currentChatId();
  // Temporary chats exist only in the page ("local:..."), so there is nothing to attach to later.
  if (chatId && CHAT_ID.test(chatId)) post({ type: "queueMessage", chatId, body });
  else post({ type: "cannotQueue" });
}

function readComposer(): { el: HTMLElement; text: string } | null {
  const el = document.getElementById("chat-input");
  if (!el) return null;
  const text = el instanceof HTMLTextAreaElement ? el.value : (el.innerText ?? el.textContent);
  return { el, text: (text ?? "").trim() };
}

function compose(text: string, url: string, chatId: string | null, post: (m: PageMessage) => void) {
  if (currentChatId() !== chatId) {
    // The app asks again once that page is ready.
    window.location.assign(url);
    return;
  }
  let ticks = 0;
  let inserts = 0;
  let stable = 0;
  let expected = 0; // Composer length once the text is in; 0 while it isn't.
  const timer = setInterval(() => {
    const composer = readComposer();
    // A new chat gets its id when it is sent.
    const sent = !chatId && inserts > 0 && !!currentChatId();
    if (!sent && currentChatId() !== chatId) {
      clearInterval(timer);
      post({ type: "chatMissing" });
      return;
    }
    if (sent || stable === 4) {
      clearInterval(timer);
      post({ type: "composed" });
      return;
    }
    if (++ticks > 480 || inserts >= 5) {
      clearInterval(timer);
      post({ type: "log", event: "compose gave up", detail: `ticks ${ticks}, inserts ${inserts}` });
      return;
    }
    // The editor may not be there yet.
    if (!composer) return;
    // The site can clear the composer while it is still starting up, so make sure the text stays.
    // By length, because the editor may reformat it.
    if (expected && composer.text.length >= expected / 2) {
      stable++;
      return;
    }
    stable = 0;
    placeCaretAtEnd(composer.el);
    // The editor notices where the caret is a moment later.
    setTimeout(() => {
      const taken = insert(composer.el, composer.text ? `\n${text}` : text);
      if (!taken) return;
      inserts++;
      const length = readComposer()?.text.length ?? 0;
      // Taken but not shown: the site can turn long texts into an attachment.
      expected = length > composer.text.length ? length : 1;
      if (expected === 1) stable = 4;
    }, 50);
  }, 250);
}

function fileReceiver(
  post: (m: PageMessage) => void
): Pick<PageApi, "attach" | "fileChunk" | "fileEnd" | "filesEnd"> {
  let chunks: BlobPart[] = [];
  let files: File[] = [];
  let chatId: string | null = null;
  return {
    attach: (url, id) => {
      chunks = [];
      files = [];
      chatId = id;
      if (currentChatId() !== chatId) {
        // The app asks again once that page is ready.
        window.location.assign(url);
        return;
      }
      let ticks = 0;
      let ready = 0;
      const timer = setInterval(() => {
        // The site leaves for a new chat when this one doesn't exist.
        if (currentChatId() !== chatId) {
          clearInterval(timer);
          post({ type: "chatMissing" });
          return;
        }
        // It clears the composer while it is starting up.
        ready = readComposer() ? ready + 1 : 0;
        if (ready < 8 && ++ticks < 480) return;
        clearInterval(timer);
        post({ type: ready ? "filesWanted" : "filesRefused" });
      }, 250);
    },
    fileChunk: (base64) => {
      chunks.push(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    },
    fileEnd: (name, type) => {
      // The site takes anything pasted as text/plain for text. It knows the file by its extension.
      files.push(new File(chunks, name, { type: type === "text/plain" ? "" : type }));
      chunks = [];
    },
    filesEnd: () => {
      // The user may have opened another chat meanwhile.
      if (currentChatId() !== chatId) {
        files = [];
        post({ type: "chatMissing" });
        return;
      }
      const composer = readComposer();
      const clipboardData = new DataTransfer();
      files.forEach((f) => clipboardData.items.add(f));
      files = [];
      const paste = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
      const taken = !!composer && !composer.el.dispatchEvent(paste);
      post({ type: taken ? "composed" : "filesRefused" });
    },
  };
}

function placeCaretAtEnd(el: HTMLElement) {
  el.focus();
  if (el instanceof HTMLTextAreaElement || !el.lastElementChild || !el.innerText.trim()) return;
  const selection = window.getSelection();
  selection?.selectAllChildren(el.lastElementChild);
  selection?.collapseToEnd();
}

/** Returns whether the text was accepted. */
function insert(el: HTMLElement, text: string): boolean {
  if (el instanceof HTMLTextAreaElement) {
    el.value += text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  // As a paste, which the rich-text editor handles itself. Inserting several lines through
  // execCommand loses the text on 0.6.
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  const paste = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
  return !el.dispatchEvent(paste);
}

function clearComposer(el: HTMLElement) {
  if (el instanceof HTMLTextAreaElement) {
    el.value = "";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  // Goes through the rich-text editor's own input handling, so its state stays in step.
  el.focus();
  document.execCommand("selectAll");
  document.execCommand("delete");
}

/**
 * While offline, takes over sending before the site does: otherwise it would add a message and an
 * empty reply to the page that the server never sees.
 */
function installSendInterception(post: (m: PageMessage) => void, isOnline: () => boolean) {
  const intercept = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    const composer = readComposer();
    if (!composer?.text) return;
    const chatId = currentChatId();
    if (!chatId) {
      // Leaves the text in place so nothing typed is lost.
      post({ type: "cannotQueue" });
      return;
    }
    post({ type: "queueMessage", chatId, body: { uiText: composer.text } });
    clearComposer(composer.el);
  };

  document.addEventListener(
    "keydown",
    (e) => {
      if (isOnline() || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      // On touch keyboards the site treats Enter as a new line.
      if ("ontouchstart" in window || navigator.maxTouchPoints > 0) return;
      if ((e.target as Element | null)?.closest?.("#chat-input")) intercept(e);
    },
    true
  );
  document.addEventListener(
    "click",
    (e) => {
      if (!isOnline() && (e.target as Element | null)?.closest?.("#send-message-button")) {
        intercept(e);
      }
    },
    true
  );
  document.addEventListener(
    "submit",
    (e) => {
      if (!isOnline() && (e.target as Element | null)?.querySelector?.("#chat-input")) intercept(e);
    },
    true
  );
}

const FILE_PATH = /\/api\/v1\/files\/[^/]+\/content(\/[^/]+)?$/;

/**
 * Links to an uploaded file expect a new tab. Here the file would take the place of the chat, and
 * another browser isn't signed in, so save it instead. Returns false for other links.
 */
function saveLinkedFile(link: URL, post: (m: PageMessage) => void): boolean {
  if (link.origin !== window.location.origin || !FILE_PATH.test(link.pathname)) return false;
  // Only then does the server always send the name.
  sendFile(window.fetch(`${link.pathname}?attachment=true`), null, post);
  return true;
}

function installLinks(post: (m: PageMessage) => void) {
  const openExternal = (url: string) => {
    const href = new URL(url, window.location.href);
    if (saveLinkedFile(href, post)) return;
    if (/^https?:$/.test(href.protocol)) post({ type: "externalLink", url: href.toString() });
  };
  window.open = (url) => {
    if (url) openExternal(String(url));
    return null;
  };
  document.addEventListener(
    "click",
    (e) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || !/^https?:$/.test(a.protocol)) return;
      if (a.origin === window.location.origin) {
        if (saveLinkedFile(new URL(a.href), post)) e.preventDefault();
        return;
      }
      e.preventDefault();
      openExternal(a.href);
    },
    true
  );
}

let downloads = 0;
/** Returns a function to call when this download has ended, one way or another. */
function downloadStarted(post: (m: PageMessage) => void): () => void {
  if (++downloads === 1) post({ type: "downloading", active: true });
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    if (--downloads === 0) post({ type: "downloading", active: false });
  };
}

/** The name in a Content-Disposition header, as Open WebUI writes it. */
function nameFrom(res: Response): string {
  const name = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get("content-disposition") ?? "")?.[1];
  try {
    return name ? decodeURIComponent(name) : "file";
  } catch {
    return "file";
  }
}

/** @param filename - Null to use the name the server sends. */
function sendFile(
  response: Promise<Response>,
  filename: string | null,
  post: (m: PageMessage) => void
) {
  const end = downloadStarted(post);
  let name = filename;
  response
    .then((r) => {
      if (!r.ok) throw new Error(`Status ${r.status}`);
      name ??= nameFrom(r);
      return r.blob();
    })
    .then((blob) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        post({
          type: "downloadBlob",
          filename: name ?? "file",
          mime: blob.type || "application/octet-stream",
          base64: String(reader.result).split(",")[1] ?? "",
        });
        end();
      };
      reader.readAsDataURL(blob);
    })
    .catch((e) => {
      post({ type: "downloadFailed", detail: String(e) });
      end();
    });
}

/** A WebView can't save blob: links itself, so hand their contents to the app. */
function installDownloads(origFetch: typeof fetch, post: (m: PageMessage) => void) {
  const capture = (a: HTMLAnchorElement): boolean => {
    if (!a.hasAttribute("download") || !/^(blob|data):/.test(a.href)) return false;
    sendFile(origFetch(a.href), a.download || "download", post);
    return true;
  };

  // The site fetches an uploaded file itself, and only then clicks a link. From 0.14 the address
  // tells such a request from one that only shows the file.
  const siteFetch = window.fetch;
  window.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!/\/api\/v1\/files\/[^/?]+\/content\?attachment=true/.test(url)) {
      return siteFetch.call(window, input as RequestInfo, init);
    }
    const end = downloadStarted(post);
    try {
      const res = await siteFetch.call(window, input as RequestInfo, init);
      if (!res.ok) end();
      const blob = res.blob.bind(res);
      res.blob = () => blob().finally(end);
      return res;
    } catch (e) {
      end();
      throw e;
    }
  };

  // Libraries usually click a link that was never added to the document, so a listener alone
  // would miss it.
  const { click, dispatchEvent } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = function () {
    if (!capture(this)) click.call(this);
  };
  HTMLAnchorElement.prototype.dispatchEvent = function (event) {
    return event.type === "click" && capture(this) ? true : dispatchEvent.call(this, event);
  };
  document.addEventListener(
    "click",
    (e) => {
      const a = (e.target as Element | null)?.closest?.("a[download]") as HTMLAnchorElement | null;
      if (a && capture(a)) e.preventDefault();
    },
    true
  );
}

/**
 * Older versions of the app registered the worker from webui-sw/. It kept a second copy of every
 * chat, and of the site's files after each server update, and never deleted them. The WebView's own
 * cache and the chats saved in the app do the same job.
 */
async function removeServiceWorker() {
  if ("serviceWorker" in navigator) {
    for (const r of await navigator.serviceWorker.getRegistrations()) {
      const worker = r.active ?? r.waiting ?? r.installing;
      if (worker && new URL(worker.scriptURL).pathname === "/sw.js") await r.unregister();
    }
  }
  if ("caches" in window) {
    for (const name of await caches.keys()) {
      if (/^owui-(shell|asset|api)-/.test(name)) await caches.delete(name);
    }
  }
}

async function reportVersion(origFetch: typeof fetch, post: (m: PageMessage) => void) {
  const res = await origFetch("/_app/version.json", { cache: "no-store" });
  const version = res.ok ? (await res.json())?.version : null;
  if (typeof version === "string") post({ type: "webVersion", version });
}

/**
 * Mirrors the device's dark mode. The WebView doesn't report it reliably through matchMedia, and
 * it has to be right before first paint to avoid a flash.
 */
function installTheme(initial: boolean): (dark: boolean) => void {
  const listeners = new Set<(e: any) => void>();
  const query = {
    matches: initial,
    media: "(prefers-color-scheme: dark)",
    onchange: null as ((e: any) => void) | null,
    addListener: (fn: any) => void listeners.add(fn),
    removeListener: (fn: any) => void listeners.delete(fn),
    addEventListener: (type: string, fn: any) => void (type === "change" && listeners.add(fn)),
    removeEventListener: (type: string, fn: any) =>
      void (type === "change" && listeners.delete(fn)),
    dispatchEvent: () => true,
  };
  const orig = window.matchMedia?.bind(window);
  window.matchMedia = ((q: string) =>
    /\(prefers-color-scheme:\s*dark\)/i.test(q) ? query : orig?.(q)) as typeof window.matchMedia;

  const apply = (dark: boolean) => {
    query.matches = dark;
    const name = dark ? "dark" : "light";
    const html = document.documentElement;
    if (html) {
      html.classList.toggle("dark", dark);
      html.setAttribute("data-theme", name);
      html.style.colorScheme = name;
    }
    try {
      const stored = localStorage.getItem("theme");
      if (stored === null || /^(system|auto)$/i.test(stored)) {
        localStorage.setItem("theme", name);
        localStorage.setItem("resolvedTheme", name);
      }
    } catch {
      // Storage can be blocked; the class above is enough for this page.
    }
    const event = { matches: dark, media: query.media };
    query.onchange?.(event);
    listeners.forEach((fn) => fn(event));
  };
  apply(initial);
  return apply;
}
