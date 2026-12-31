/** @jest-environment jsdom */
import {
  pageScript,
  parsePageMessage,
  requestScript,
  savedChatScript,
  composeScript,
  downloadScript,
  setOnlineScript,
} from "../../lib/bridge";

// Runs the generated script, exactly as the WebView receives it.
const run = (code: string) => window.eval(code);
const HOST = window.location.host;
const CHAT = "11111111-2222-4333-8444-555555555555";
const flush = () => new Promise((r) => setTimeout(r, 20));

let messages: any[];
let network: jest.Mock;
const ofType = (t: string) => messages.filter((m) => m.type === t);
const reply = (json: unknown, headers = {}) => ({
  ok: true,
  status: 200,
  headers: new Map(Object.entries(headers)),
  text: async () => JSON.stringify(json),
  json: async () => json,
  clone() {
    return this;
  },
});

beforeAll(() => {
  (window as any).Request ??= class {};
  (window as any).Headers ??= class {
    constructor(private h: Record<string, string> = {}) {}
    get(name: string) {
      return Object.entries(this.h).find(([k]) => k.toLowerCase() === name)?.[1] ?? null;
    }
  };
  (window as any).ReactNativeWebView = {
    postMessage: (raw: string) => messages.push(parsePageMessage(raw, "n")),
  };
  network = jest.fn(async () => reply({}));
  (window as any).fetch = (...args: any[]) => network(...args);
  messages = [];
  run(pageScript({ host: HOST, nonce: "n", online: true, dark: true }));
  expect(ofType("installed")).toHaveLength(1);
  expect(ofType("log")).toEqual([]);
});

beforeEach(() => {
  messages = [];
  network.mockReset().mockImplementation(async () => reply({}));
  window.history.pushState({}, "", `/c/${CHAT}`);
  document.body.innerHTML = `<form><textarea id="chat-input"></textarea>
    <button id="send-message-button" type="button"><span>Send</span></button></form>`;
  run(setOnlineScript(true));
});

const type = (text: string) => {
  (document.getElementById("chat-input") as HTMLTextAreaElement).value = text;
};
const clickSend = () => document.querySelector<HTMLElement>("#send-message-button span")!.click();

it("installs once", () => {
  run(pageScript({ host: HOST, nonce: "n", online: true, dark: true }));
  expect(messages).toEqual([]);
});

it("downloads a file with the page's session, and reports a refusal", async () => {
  const file = {
    ok: true,
    status: 200,
    blob: async () => new Blob(["hi"], { type: "text/plain" }),
  };
  network.mockResolvedValueOnce(file as any);
  run(downloadScript("/api/v1/files/1/content", "a.txt"));
  network.mockResolvedValueOnce({ ok: false, status: 401 } as any);
  run(downloadScript("/api/v1/files/2/content", "b.txt"));
  await new Promise((r) => setTimeout(r, 100));
  expect(ofType("downloadBlob")).toMatchObject([{ filename: "a.txt", base64: "aGk=" }]);
  expect(ofType("downloadFailed")).toHaveLength(1);
});

it("adds shared text again when the site clears the composer while starting", async () => {
  window.history.pushState({}, "", "/");
  document.body.innerHTML = `<textarea id="chat-input">draft</textarea>`;
  const el = document.querySelector("textarea")!;
  run(composeScript("shared", "http://localhost/", null));
  await new Promise((r) => setTimeout(r, 400));
  expect(el.value).toBe("draft\nshared");
  el.value = "";
  await new Promise((r) => setTimeout(r, 1700));
  expect(el.value).toBe("shared");
  expect(ofType("composed")).toHaveLength(1);
});

it("follows signing out and in again", async () => {
  const wait = () => new Promise((r) => setTimeout(r, 600));
  await wait();
  messages = [];
  window.history.pushState({}, "", "/auth");
  await wait();
  window.history.pushState({}, "", "/");
  await wait();
  expect(messages.map((m) => m.type)).toEqual(["signedOut", "ready"]);
});

it("applies the device theme", () => {
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(window.matchMedia("(prefers-color-scheme: dark)").matches).toBe(true);
});

describe("sending while offline", () => {
  beforeEach(() => run(setOnlineScript(false)));

  it("queues the text for the open chat and clears the composer", () => {
    const site = jest.fn();
    document.getElementById("send-message-button")!.addEventListener("click", site);
    type("hello");
    clickSend();
    expect(messages).toEqual([{ type: "queueMessage", chatId: CHAT, body: { uiText: "hello" } }]);
    expect((document.getElementById("chat-input") as HTMLTextAreaElement).value).toBe("");
    expect(site).not.toHaveBeenCalled();
  });

  it("explains itself and keeps the text in a new chat", () => {
    window.history.pushState({}, "", "/");
    type("first message");
    clickSend();
    expect(messages).toEqual([{ type: "cannotQueue" }]);
    expect((document.getElementById("chat-input") as HTMLTextAreaElement).value).toBe(
      "first message"
    );
  });
});

it("leaves sending alone while online", () => {
  type("hello");
  clickSend();
  expect(messages).toEqual([]);
});

describe("chat requests", () => {
  const send = (error: Error) => {
    network.mockRejectedValue(error);
    return window
      .fetch("/api/chat/completions", {
        method: "POST",
        body: JSON.stringify({ model: "m", chat_id: CHAT }),
      })
      .catch(() => {});
  };

  it("queues a request that never reached the server", async () => {
    await send(new TypeError("Failed to fetch"));
    expect(messages).toEqual([
      { type: "queueMessage", chatId: CHAT, body: { model: "m", chat_id: CHAT } },
    ]);
  });

  it("does not queue when the user pressed stop", async () => {
    await send(Object.assign(new Error("aborted"), { name: "AbortError" }));
    expect(messages).toEqual([]);
  });

  it("caches opened chats", async () => {
    network.mockResolvedValue(reply({ id: CHAT, chat: {} }));
    await window.fetch(`/api/v1/chats/${CHAT}`);
    await flush();
    expect(ofType("cacheResponse")).toHaveLength(1);
  });

  it("hands over a chat again only when it changed, even within the same second", async () => {
    const open = async (content: string) => {
      const chat = { history: { messages: { a: { content } } } };
      network.mockResolvedValue(reply({ id: CHAT, updated_at: 1, chat }));
      await window.fetch(`/api/v1/chats/${CHAT}`);
      await flush();
    };
    await open("partial");
    await open("partial");
    expect(ofType("cacheResponse")).toHaveLength(1);
    await open("partial, now complete");
    expect(ofType("cacheResponse")).toHaveLength(2);
  });
});

describe("token capture", () => {
  it("reads the server's token, and again when it changes", async () => {
    for (const t of ["one", "one", "two"]) {
      await window.fetch("/api/x", { headers: { Authorization: `Bearer ${t}` } });
    }
    expect(ofType("authToken").map((m) => m.token)).toEqual(["one", "two"]);
  });

  it("ignores keys sent to other hosts", async () => {
    await window.fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: "Bearer sk-secret" },
    });
    expect(messages).toEqual([]);
  });
});

it("makes API requests for the app", async () => {
  network.mockResolvedValue(reply({ a: "\u2028" }));
  run(requestScript("7", "/api/x", "POST", { q: "it's\u2028" }, 1000));
  await flush();
  expect(network.mock.calls[0][1].body).toBe(JSON.stringify({ q: "it's\u2028" }));
  expect(messages).toEqual([{ type: "apiResponse", id: "7", status: 200, body: '{"a":"\u2028"}' }]);
});

it("does not capture its own requests", async () => {
  network.mockResolvedValue(reply({ id: CHAT, chat: {} }));
  run(requestScript("8", `/api/v1/chats/${CHAT}`, "GET", undefined, 1000));
  network.mockRejectedValueOnce(new TypeError("offline"));
  run(requestScript("9", "/api/chat/completions", "POST", { chat_id: CHAT }, 1000));
  await flush();
  expect(messages.map((m) => m.type)).toEqual(["apiResponse", "apiResponse"]);
});

it("hands generated files to the app", async () => {
  network.mockResolvedValue({
    ok: true,
    status: 200,
    blob: async () => new Blob(["hi"], { type: "text/plain" }),
  });
  const a = document.createElement("a");
  a.download = "chat.txt";
  a.href = "blob:http://localhost/1";
  a.dispatchEvent(new MouseEvent("click"));
  await flush();
  expect(messages).toEqual([
    { type: "downloading", active: true },
    { type: "downloadBlob", filename: "chat.txt", mime: "text/plain", base64: "aGk=" },
    { type: "downloading", active: false },
  ]);
});

it("saves linked files instead of leaving the chat, however they are opened", async () => {
  const url = "/api/v1/files/1/content";
  network.mockImplementation(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.txt" },
    blob: async () => new Blob(["hi"], { type: "text/plain" }),
  }));
  document.body.innerHTML = `<a href="${url}" target="_blank"><i>Open file</i></a>
    <a id="page" href="/workspace">Workspace</a>`;
  const click = (selector: string) => {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.querySelector(selector)!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(click("i")).toBe(true);
  await flush();
  window.open(`http://localhost${url}`, "_blank");
  await flush();
  expect(network.mock.calls.map((c) => c[0])).toEqual(Array(2).fill(`${url}?attachment=true`));
  expect(ofType("downloadBlob").map((m) => (m as { filename: string }).filename)).toEqual([
    "résumé.txt",
    "résumé.txt",
  ]);
  expect(ofType("externalLink")).toEqual([]);
  document.addEventListener("click", (e) => e.preventDefault(), { once: true }); // jsdom can't leave
  messages = [];
  click("#page");
  await flush();
  expect(messages).toEqual([]);
});

it("tells the app while the site fetches a file to save, but not one to show", async () => {
  const url = "/api/v1/files/1/content?attachment=";
  const active = () => ofType("downloading").map((m) => (m as { active: boolean }).active);
  const file = () => ({ ok: true, status: 200, blob: async () => new Blob(["hi"]) });
  network.mockImplementation(async () => file());
  await (await window.fetch(`${url}false`)).blob();
  expect(active()).toEqual([]);
  const res = await window.fetch(`${url}true`);
  expect(active()).toEqual([true]);
  await res.blob();
  expect(active()).toEqual([true, false]);

  network.mockResolvedValueOnce({ ok: false, status: 404, blob: async () => new Blob() });
  await window.fetch(`${url}true`);
  network.mockRejectedValueOnce(new TypeError("offline"));
  await expect(window.fetch(`${url}true`)).rejects.toThrow("offline");
  expect(active()).toEqual([true, false, true, false, true, false]);
});

describe("parsePageMessage", () => {
  it.each([
    ["wrong nonce", { type: "authToken", token: "t", nonce: "x" }],
    ["unknown type", { type: "toString", nonce: "n" }],
    ["bad chat id", { type: "queueMessage", chatId: "../x", body: {}, nonce: "n" }],
    ["unsafe link", { type: "externalLink", url: "javascript:alert(1)", nonce: "n" }],
  ])("rejects a message with %s", (_, m) => {
    expect(parsePageMessage(JSON.stringify(m), "n")).toBeNull();
  });
});

it("opens a chat from the app's copy when the server can't be reached", async () => {
  (window as any).Response ??= class {
    constructor(private body: string) {}
    json = async () => JSON.parse(this.body);
  };
  network.mockRejectedValue(new TypeError("Failed to fetch"));
  const path = `/api/v1/chats/${CHAT}`;

  const opened = window.fetch(path);
  await flush();
  const [ask] = ofType("savedChat");
  expect(ask.chatId).toBe(CHAT);
  run(savedChatScript(ask.id, { id: CHAT, chat: { title: "Saved" } }));
  expect(await (await opened).json()).toMatchObject({ chat: { title: "Saved" } });
  expect(ofType("cacheResponse")).toEqual([]);

  const missing = window.fetch(path);
  missing.catch(() => {});
  await flush();
  run(savedChatScript(ofType("savedChat")[1].id, undefined));
  await expect(missing).rejects.toThrow("Failed to fetch");

  await expect(window.fetch(path, { method: "DELETE" })).rejects.toThrow("Failed to fetch");
  expect(ofType("savedChat")).toHaveLength(2);
});
