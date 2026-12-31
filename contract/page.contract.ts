/**
 * Drives the real Open WebUI pages in Chrome with our injected script, to catch upstream changes to
 * the markup and URLs it depends on.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { launch, type Browser, type Page } from "puppeteer-core";
import {
  attachScript,
  composeScript,
  fileChunkScript,
  fileEndScript,
  filesEndScript,
  pageScript,
  parsePageMessage,
  requestScript,
  setOnlineScript,
} from "../lib/bridge";
import { plainFetch } from "./plain-fetch";

const BASE = process.env.OWUI_URL!;
const HOST = new URL(BASE).host;
const CHROME =
  process.env.CHROME_PATH ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : "/usr/bin/google-chrome");

let browser: Browser;
let page: Page;
let messages: any[] = [];

async function until<T>(what: string, fn: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (let i = 0; i < 100; i++) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${what}. Got: ${JSON.stringify(messages).slice(0, 800)}`);
}
const ofTypes = (...types: string[]) => messages.filter((m) => types.includes(m.type));
const message = (type: string) => until(type, () => messages.find((m) => m.type === type));

let nextId = 0;
async function request(method: string, path: string, body?: unknown) {
  const id = String(nextId++);
  await page.evaluate(requestScript(id, path, method, body, 10000));
  const r = await until(path, () => messages.find((m) => m.type === "apiResponse" && m.id === id));
  return { status: r.status, json: JSON.parse(r.body) };
}

const composerText = () =>
  page.$eval("#chat-input", (el: any) => (el.value ?? el.innerText).trim() as string);
async function compose(text: string) {
  await page.waitForSelector("#chat-input", { visible: true });
  await page.click("#chat-input");
  await page.keyboard.type(text);
  await until("typed text", async () => (await composerText()) === text);
}
const clickSend = async () => {
  await page.waitForSelector("#send-message-button:not([disabled])");
  await page.click("#send-message-button");
};

before(async () => {
  browser = await launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  page = await browser.newPage();
  await page.exposeFunction("__toApp", (raw: string) => {
    const m = parsePageMessage(raw, "n");
    if (m) messages.push(m);
  });
  await page.evaluateOnNewDocument(
    `window.ReactNativeWebView={postMessage:(m)=>window.__toApp(m)};` +
      pageScript({ host: HOST, nonce: "n", online: true, dark: true })
  );
  await page.goto(BASE);
  await message("signedOut");
  await page.evaluate(async () => {
    // The account made by open-webui.contract.ts, or a new one when run on its own.
    const body = { name: "Test", email: "test@example.com", password: "Contract-test-1" };
    const post = (path: string) =>
      fetch(`/api/v1/auths/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    let res = await post("signin");
    if (!res.ok) res = await post("signup");
    if (!res.ok) throw new Error(`Sign-in: ${res.status} ${await res.text()}`);
    // Before 0.14 the site keeps its own token.
    const { token } = await res.json();
    if (token) localStorage.setItem("token", token);
  });
  messages = [];
  await page.goto(BASE);
  await message("ready");
  // New accounts get the release notes, which cover the composer. Closing them is remembered.
  await page.waitForFunction(() => document.body.innerText.includes("What's New in"));
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((b) => b.innerText.includes("Okay, Let's Go!"))!.click();
  });
  await page.waitForFunction(() => !document.body.innerText.includes("What's New in"));
  await new Promise((r) => setTimeout(r, 1000)); // for the site to save that
});
after(() => browser?.close());
beforeEach(() => {
  messages = [];
});

test("reports no errors while installing", async () => {
  await page.reload();
  await message("installed");
  assert.deepEqual(
    messages.filter((m) => m.type === "log"),
    []
  );
  await message("ready");
});

test("makes signed-in API requests through the page", async () => {
  assert.equal((await request("GET", "/api/v1/chats/?page=1")).status, 200);
});

test("keeps the text of a new chat when offline", async () => {
  await page.goto(BASE);
  await message("ready");
  await page.evaluate(setOnlineScript(false));
  await compose("brand new");
  await clickSend();
  await message("cannotQueue");
  assert.equal(await composerText(), "brand new");
});

test("queues a message in an existing chat and clears the composer when offline", async () => {
  const chat = { models: ["stub-model"], history: { messages: {}, currentId: null }, messages: [] };
  const { json } = await request("POST", "/api/v1/chats/new", { chat: { title: "P", ...chat } });
  messages = [];
  await page.goto(`${BASE}/c/${json.id}`);
  await message("ready");
  // The site also requests the chat itself, which we save for offline reading.
  assert.equal((await message("cacheResponse")).data.id, json.id);

  await page.evaluate(setOnlineScript(false));
  await compose("queue me");
  await clickSend();
  const { chatId, body } = await message("queueMessage");
  assert.deepEqual({ chatId, body }, { chatId: json.id, body: { uiText: "queue me" } });
  await until("an empty composer", async () => (await composerText()) === "");
  // The site must not have shown it as sent.
  assert.equal(await page.evaluate(() => document.body.innerText.includes("queue me")), false);
});

test("puts shared text in the composer of a new chat, without sending it", async () => {
  const text = "First line\nhttps://example.com/a?b=1";
  await page.evaluate(composeScript(text, BASE, null));
  // An open chat is left first; the app then asks again.
  await message("ready");
  assert.equal(await page.evaluate(() => location.pathname), "/");
  await page.evaluate(composeScript(text, BASE, null));
  await message("composed");
  // Some versions keep the unsent draft of the earlier test, which must not be lost either.
  const composed = (await composerText()).replace(/\n+/g, "\n");
  assert.ok([text, `brand new\n${text}`].includes(composed), composed);
  assert.equal(await page.evaluate(() => location.pathname), "/");
});

test("adds shared files to a new chat, without sending them", async () => {
  await page.evaluate(attachScript(BASE, null));
  await message("filesWanted");
  // In two parts, as large files arrive.
  await page.evaluate(fileChunkScript(Buffer.from("abc").toString("base64")));
  await page.evaluate(fileChunkScript(Buffer.from("def\n").toString("base64")));
  await page.evaluate(fileEndScript("shared-notes.txt", "text/plain"));
  const pixel =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await page.evaluate(fileChunkScript(pixel));
  await page.evaluate(fileEndScript("shared.png", "image/png"));
  await page.evaluate(filesEndScript());
  await message("composed");
  await page.waitForFunction(() => document.body.innerText.includes("shared-notes.txt"));
  await until("the uploaded files", async () => {
    const { json } = await request("GET", "/api/v1/files/?content=false");
    const names = JSON.stringify(json);
    return names.includes("shared-notes.txt") && names.includes('"size":7');
  });
  await page.waitForSelector("form img, #message-input-container img", { timeout: 10000 });
  assert.equal(await page.evaluate(() => location.pathname), "/");
});

test("saves a linked file under its own name, and stays in the chat", async () => {
  await page.evaluate(async () => {
    const form = new FormData();
    form.append("file", new File(["linked"], "plan für 2027.txt", { type: "text/plain" }));
    const token = localStorage.getItem("token");
    const headers: HeadersInit = token ? { authorization: `Bearer ${token}` } : {};
    const res = await fetch("/api/v1/files/", { method: "POST", body: form, headers });
    const a = document.createElement("a");
    a.href = `/api/v1/files/${(await res.json()).id}/content`;
    a.target = "_blank";
    document.body.append(a);
    a.click();
    a.remove();
  });
  const saved = (await message("downloadBlob")) as { filename: string; base64: string };
  assert.equal(saved.filename, "plan für 2027.txt");
  assert.equal(Buffer.from(saved.base64, "base64").toString(), "linked");
  assert.equal(await page.evaluate(() => location.pathname), "/");
});

test("adds shared text and files to an existing chat, and says when it is gone", async () => {
  const chat = { models: ["stub-model"], history: { messages: {}, currentId: null }, messages: [] };
  const { json } = await request("POST", "/api/v1/chats/new", { chat: { title: "S", ...chat } });
  const url = `${BASE}/c/${json.id}`;
  messages = [];
  await page.evaluate(attachScript(url, json.id));
  await message("ready");
  assert.equal(await page.evaluate(() => location.pathname), `/c/${json.id}`);
  await page.evaluate(attachScript(url, json.id));
  await message("filesWanted");
  await page.evaluate(fileChunkScript(Buffer.from("abc").toString("base64")));
  await page.evaluate(fileEndScript("for-this-chat.txt", "text/plain"));
  await page.evaluate(filesEndScript());
  await message("composed");
  await page.waitForFunction(() => document.body.innerText.includes("for-this-chat.txt"));
  messages = [];
  await page.evaluate(composeScript("and this", url, json.id));
  await message("composed");
  assert.equal(await composerText(), "and this");

  const gone = "00000000-0000-4000-8000-000000000000";
  messages = [];
  // The app gives up after the third time; the page can also tell by itself.
  for (let i = 0; i < 3 && !ofTypes("chatMissing").length; i++) {
    messages = [];
    await page.evaluate(attachScript(`${BASE}/c/${gone}`, gone));
    await until("a page", () => ofTypes("ready", "chatMissing", "filesWanted").length);
  }
  assert.deepEqual(ofTypes("filesWanted"), []);
});

test("lets the user approve the app on the site's own page", async (t) => {
  const { features } = await (await fetch(`${BASE}/api/config`)).json();
  if (!features.auth_sessions) return t.skip("not offered by this version");
  const state = "s".repeat(43);
  const callback = "http://127.0.0.1:47213/callback";
  const res = await plainFetch(`${BASE}/api/v1/auths/sessions/requests`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Contract test",
      redirect_uri: callback,
      state,
      code_challenge: "c".repeat(43),
    }),
  });
  const { session_id } = JSON.parse(await res.text());
  // The WebView stops this navigation in the same way.
  let redirect = "";
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    if (!r.url().startsWith(callback)) return void r.continue();
    redirect = r.url();
    void r.abort();
  });
  await page.goto(`${BASE}/auth/sessions/${session_id}`);
  await until("the app's name", () =>
    page.evaluate(() => document.body.innerText.includes("Contract test"))
  );
  assert.equal(redirect, "", "must wait for the user");
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    const names = buttons.map((b) => b.innerText.trim());
    const button = buttons.find((b) =>
      /^(confirm|continue|allow|approve|sign in)/i.test(b.innerText.trim())
    );
    if (!button) throw new Error(`Buttons: ${names.join(", ")}`);
    button.click();
  });
  await until("the redirect", () => redirect);
  const params = new URL(redirect).searchParams;
  assert.equal(params.get("state"), state);
  assert.ok(params.get("code"));
  // This page must not be mistaken for a signed-in or signed-out one.
  assert.deepEqual(ofTypes("ready", "signedOut"), []);
});
