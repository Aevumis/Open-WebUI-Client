import { PAGE_SCRIPT } from "./generated/page-script";

export type PageConfig = {
  host: string;
  /** Proves a message came from our script rather than, say, an HTML preview inside a chat. */
  nonce: string;
  online: boolean;
  dark: boolean;
};

export type PageMessage =
  | { type: "installed" }
  | { type: "ready" }
  /** The page shows the sign-in form. */
  | { type: "signedOut" }
  /** The user pressed sign out. */
  | { type: "userSignedOut" }
  | { type: "log"; event: string; detail?: string }
  | { type: "authToken"; token: string }
  | {
      type: "queueMessage";
      chatId: string;
      body: Record<string, unknown> | { uiText: string };
    }
  | { type: "cannotQueue" }
  | { type: "composed" }
  /** The chosen chat is open and can take the shared files. */
  | { type: "filesWanted" }
  | { type: "filesRefused" }
  /** The chat to add something to doesn't open, probably because it was deleted. */
  | { type: "chatMissing" }
  | { type: "cacheResponse"; url: string; data: unknown }
  /** Whether any file is being fetched to save it. */
  | { type: "downloading"; active: boolean }
  | { type: "downloadBlob"; filename: string; mime: string; base64: string }
  | { type: "downloadFailed"; detail: string }
  | { type: "externalLink"; url: string }
  /** Which build of the site the page runs. Changes when the server is updated. */
  | { type: "webVersion"; version: string }
  /** The page couldn't load a chat and asks for the saved copy. */
  | { type: "savedChat"; id: string; chatId: string }
  | { type: "apiResponse"; id: string; status: number; body: string };

const isString = (v: unknown): v is string => typeof v === "string";
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const VALID: { [T in PageMessage["type"]]: (m: Record<string, unknown>) => boolean } = {
  installed: () => true,
  ready: () => true,
  signedOut: () => true,
  userSignedOut: () => true,
  log: (m) => isString(m.event),
  authToken: (m) => isString(m.token) && m.token.length > 0,
  queueMessage: (m) =>
    isString(m.chatId) &&
    /^[0-9a-fA-F-]+$/.test(m.chatId) &&
    isObject(m.body) &&
    (!("uiText" in m.body) || isString(m.body.uiText)),
  cannotQueue: () => true,
  composed: () => true,
  filesWanted: () => true,
  filesRefused: () => true,
  chatMissing: () => true,
  cacheResponse: (m) => isString(m.url) && isObject(m.data),
  downloading: (m) => typeof m.active === "boolean",
  downloadBlob: (m) => isString(m.filename) && isString(m.mime) && isString(m.base64),
  downloadFailed: (m) => isString(m.detail),
  externalLink: (m) => isString(m.url) && /^https?:\/\//i.test(m.url),
  webVersion: (m) => isString(m.version),
  savedChat: (m) => isString(m.id) && isString(m.chatId) && /^[0-9a-fA-F-]+$/.test(m.chatId),
  apiResponse: (m) => isString(m.id) && typeof m.status === "number" && isString(m.body),
};

/** Returns the message, or null if it is malformed or didn't come from our script. */
export function parsePageMessage(raw: string, nonce: string): PageMessage | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(m) || m.nonce !== nonce || !isString(m.type)) return null;
  if (!Object.prototype.hasOwnProperty.call(VALID, m.type)) return null;
  const { nonce: _, ...message } = m;
  return VALID[m.type as PageMessage["type"]](m) ? (message as PageMessage) : null;
}

/** JSON is valid JavaScript, except that these separators end a line in older engines. */
const js = (v: unknown) =>
  JSON.stringify(v)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

export const pageScript = (config: PageConfig) => `${PAGE_SCRIPT}(${js(config)});true;`;
export const setOnlineScript = (v: boolean) => `window.__owui&&window.__owui.setOnline(${v});true;`;
export const setDarkScript = (v: boolean) => `window.__owui&&window.__owui.setDark(${v});true;`;
/** @param chatId - Null for a new chat. `url` opens it if another one is open. */
export const composeScript = (text: string, url: string, chatId: string | null) =>
  `window.__owui&&window.__owui.compose(${js(text)},${js(url)},${js(chatId)});true;`;
/** Files go in as attach (then wait for filesWanted), fileChunk..., fileEnd for each, filesEnd. */
export const attachScript = (url: string, chatId: string | null) =>
  `window.__owui&&window.__owui.attach(${js(url)},${js(chatId)});true;`;
export const fileChunkScript = (base64: string) =>
  `window.__owui&&window.__owui.fileChunk(${js(base64)});true;`;
export const fileEndScript = (name: string, type: string) =>
  `window.__owui&&window.__owui.fileEnd(${js(name)},${js(type)});true;`;
export const filesEndScript = () => `window.__owui&&window.__owui.filesEnd();true;`;
export const downloadScript = (url: string, filename: string) =>
  `window.__owui&&window.__owui.download(${js(url)},${js(filename)});true;`;
export const savedChatScript = (id: string, data: unknown) =>
  `window.__owui&&window.__owui.savedChat(${js(id)},${js(data ?? null)});true;`;
export const requestScript = (
  id: string,
  path: string,
  method: string,
  body: unknown,
  timeoutMs: number
) =>
  `window.__owui&&window.__owui.request(${[
    js(id),
    js(path),
    js(method),
    body === undefined ? "null" : js(JSON.stringify(body)),
    timeoutMs,
  ].join(",")});true;`;
