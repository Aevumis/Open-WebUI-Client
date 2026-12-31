/**
 * Runs our sync and send code against a real Open WebUI server.
 * Start one with: scripts/contract-test.sh <version>
 */
import * as SecureStore from "expo-secure-store";
import { getCacheIndex, readCachedEntry } from "../lib/cache";
import { messagePath } from "../lib/chat-content";
import { enqueue, drain, listOutbox } from "../lib/outbox";
import { probeServer } from "../lib/reachability";
import { findServerChats } from "../lib/server-chats";
import { syncServer } from "../lib/sync";
import { getTransport, nativeTransport, type Transport } from "../lib/transport";
import {
  endNativeAccess,
  getAccessToken,
  hasSession,
  requestSession,
  resetSessionsForTests,
  supportsAppSessions,
} from "../lib/session";
import { plainFetch } from "./plain-fetch";

const BASE = process.env.OWUI_URL!;
const HOST = new URL(BASE).host;
const MODEL = "stub-model";

const nodeFetch = global.fetch;
global.fetch = plainFetch as typeof fetch;

let api: Transport;
/** Set on servers that offer sessions to apps (0.14 and later). */
let page: Transport | null = null;

/** What the approval page does when the user confirms. */
async function approve(as: Transport) {
  const request = await requestSession(BASE);
  const id = request.approvalUrl.split("/").pop();
  const path = `/api/v1/auths/sessions/${id}/authorize?confirm=true`;
  const { json } = await as.request(path, { method: "POST" });
  const callback = (json as { redirect_uri: string }).redirect_uri;
  expect(request.isCallback(callback)).toBe(true);
  return { request, callback };
}
const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
  const r = await api.request(path, { method, body });
  if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json as any;
};

async function until<T>(what: string, fn: () => Promise<T | false | undefined>): Promise<T> {
  for (let i = 0; i < 60; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const newChat = async (title: string): Promise<string> =>
  (
    await call("POST", "/api/v1/chats/new", {
      chat: { title, models: [MODEL], history: { messages: {}, currentId: null }, messages: [] },
    })
  ).id;

const thread = async (chatId: string) => {
  const { chat } = await call("GET", `/api/v1/chats/${chatId}`);
  return messagePath(chat.history.messages, chat.history.currentId).map((m) => [m.role, m.content]);
};

/** Talks to the server like the signed-in page does: same-origin, with cookies. */
function browser(): Transport {
  const cookies = new Map<string, string>();
  return {
    kind: "page",
    request: async (path, { method = "GET", body } = {}) => {
      const res = await nodeFetch(BASE + path, {
        method,
        headers: {
          "content-type": "application/json",
          origin: BASE,
          "sec-fetch-site": "same-origin",
          cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(c)!;
        cookies.set(name!, value!);
      }
      return { status: res.status, json: await res.json().catch(() => undefined) };
    },
  };
}

beforeAll(async () => {
  const site = browser();
  const credentials = { name: "Test", email: "test@example.com", password: "Contract-test-1" };
  const res = await site.request("/api/v1/auths/signup", { method: "POST", body: credentials });
  if (res.status !== 200) throw new Error(`Signup: ${res.status} ${JSON.stringify(res.json)}`);
  // Use the same route as the app: the token if the site exposes one, else a session of our own.
  const { token } = res.json as { token?: string };
  if (token) api = nativeTransport(BASE, token);
  else {
    page = site;
    expect(await supportsAppSessions(BASE)).toBe(true);
    const { request, callback } = await approve(site);
    await request.finish(callback);
    api = (await getTransport(BASE))!;
    expect(api.kind).toBe("native");
  }
  await until("the stub model", async () =>
    (await call("GET", "/api/models")).data.some((m: any) => m.id === MODEL)
  );
});

it("finds chats on the server by title", async () => {
  const id = await newChat("Zebra crossing notes");
  expect((await findServerChats(api, HOST, "zebra crossing")).map((c) => c.id)).toEqual([id]);
  expect((await findServerChats(api, HOST, "")).map((c) => c.id)).toContain(id);
  expect(await findServerChats(api, HOST, "no such chat anywhere")).toEqual([]);
});

it("recognises the server", async () => {
  expect(await probeServer(BASE)).toMatchObject({ reachable: true, version: expect.any(String) });
});

it("delivers queued messages, in order, with replies saved in the chat", async () => {
  const chatId = await newChat("Outbox");
  await enqueue(HOST, { chatId, body: { uiText: "first" }, createdAt: 1 });
  await enqueue(HOST, { chatId, body: { uiText: "second" }, createdAt: 2 });

  await until("the outbox to empty", async () => {
    await drain(HOST, api);
    const left = await listOutbox(HOST);
    expect(left.filter((i) => i.status === "failed")).toEqual([]);
    return left.length === 0;
  });
  // The stub model answers with the user messages it was given.
  const expected = [
    ["user", "first"],
    ["assistant", "seen: first"],
    ["user", "second"],
    ["assistant", "seen: first | second"],
  ];
  await until("the replies", async () => (await thread(chatId)).at(-1)?.[1]);
  expect(await thread(chatId)).toEqual(expected);
});

it("does not duplicate a message when the response is lost", async () => {
  const chatId = await newChat("Lost response");
  await enqueue(HOST, { chatId, body: { uiText: "once" } });
  let lost = false;
  const flaky: Transport = {
    kind: "native",
    request: async (path, init) => {
      const r = await api.request(path, init);
      if (path === "/api/chat/completions" && !lost) {
        lost = true;
        const { NetworkError } = jest.requireActual("../lib/transport");
        throw new NetworkError("lost");
      }
      return r;
    },
  };
  expect(await drain(HOST, flaky)).toMatchObject({ stopped: "offline" });
  await until("the reply", async () => (await thread(chatId)).at(-1)?.[1]);
  expect(await drain(HOST, flaky)).toMatchObject({ sent: 1 });
  expect(await thread(chatId)).toEqual([
    ["user", "once"],
    ["assistant", "seen: once"],
  ]);
});

it("reports a deleted chat instead of asking for a sign-in", async () => {
  await enqueue(HOST, {
    chatId: "00000000-0000-4000-8000-000000000000",
    body: { uiText: "orphan" },
  });
  expect(await drain(HOST, api)).toEqual({ sent: 0, failed: 1 });
});

it("syncs new and changed chats, including pinned ones", async () => {
  const pinned = await newChat("Pinned");
  await call("POST", `/api/v1/chats/${pinned}/pin`);
  const chatId = await newChat("Changing");
  expect(await syncServer(BASE, HOST, api)).toMatchObject({ ok: true, failed: 0 });
  const titles = (await getCacheIndex()).map((c) => c.title);
  expect(titles).toEqual(expect.arrayContaining(["Pinned", "Changing"]));
  expect(await syncServer(BASE, HOST, api)).toEqual({ ok: true, downloaded: 0, failed: 0 });

  await new Promise((r) => setTimeout(r, 1100)); // timestamps have one-second resolution
  await enqueue(HOST, { chatId, body: { uiText: "update" } });
  await drain(HOST, api);
  await until("the reply", async () => (await thread(chatId)).at(-1)?.[1]);
  expect(await syncServer(BASE, HOST, api)).toMatchObject({ ok: true, downloaded: 1 });
  const entry = await readCachedEntry(HOST, chatId);
  expect(Object.keys(entry!.data.chat!.history!.messages)).toHaveLength(2);
});

it("reports an invalid session", async () => {
  const bad = nativeTransport(BASE, "not-a-token");
  expect(await syncServer(BASE, HOST, bad)).toMatchObject({ ok: false, reason: "auth" });
});

describe("the app's own session", () => {
  const KEY = `session.${HOST.replace(":", "_3a_")}`;
  const read = async () => JSON.parse((await SecureStore.getItemAsync(KEY))!);
  /** As after a restart, with the access token expired. */
  const expire = async (changes = {}) => {
    await SecureStore.setItemAsync(
      KEY,
      JSON.stringify({
        ...(await read()),
        access: "x",
        accessExpiresAt: 1,
        renewedAt: 0,
        ...changes,
      })
    );
    resetSessionsForTests();
  };
  const works = async () => (await api.request("/api/v1/auths/")).status === 200;

  it("is renewed when it expires, once for simultaneous requests", async () => {
    if (!page) return;
    const before = await read();
    await expire();
    expect(await Promise.all([works(), works(), works()])).toEqual([true, true, true]);
    expect((await read()).refresh).not.toBe(before.refresh);
    await expire();
    expect(await works()).toBe(true);
  });

  it("survives a lost renewal response, even across a restart", async () => {
    if (!page) return;
    await expire();
    global.fetch = (async (...args: Parameters<typeof plainFetch>) => {
      await plainFetch(...args);
      throw new TypeError("lost");
    }) as any;
    await expect(getAccessToken(BASE)).rejects.toThrow("lost");
    global.fetch = plainFetch as typeof fetch;
    resetSessionsForTests();
    expect(await works()).toBe(true);
  });

  it("refuses an answer to another request", async () => {
    if (!page) return;
    const { request, callback } = await approve(page);
    const forged = callback.replace(/state=\w+/, "state=other");
    await expect(request.finish(forged)).rejects.toThrow("didn’t match");
  });

  it("is ended on the server too, also when the access token has expired", async () => {
    if (!page) return;
    const { id } = await read();
    const listed = async () =>
      ((await page!.request("/api/v1/auths/sessions")).json as { id: string }[]).some(
        (s) => s.id === id
      );
    expect(await listed()).toBe(true);
    await expire();
    await endNativeAccess(BASE);
    expect(await hasSession(HOST)).toBe(false);
    await until("the session to end", async () => !(await listed()));
  });
});
