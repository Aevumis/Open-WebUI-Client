jest.mock("expo-file-system/legacy", () => ({
  documentDirectory: "file:///docs/",
  readAsStringAsync: jest.fn(async () => Promise.reject(new Error("missing"))),
  deleteAsync: jest.fn(),
}));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: () => () => {} },
}));
jest.mock("../constants", () => ({
  ...jest.requireActual("../constants"),
  BACKGROUND_REPLY_POLL_MS: 20,
  BACKGROUND_SEND_BUDGET_MS: 1000,
}));
import * as SecureStore from "expo-secure-store";
import * as Notifications from "expo-notifications";
import { runInBackground } from "../background";
import { getCacheIndex } from "../cache";
import { resetDbForTests } from "../db";
import { parseTarget } from "../notifications";
import { enqueue, listOutbox } from "../outbox";
import { forgetEngine } from "../server-engine";
import { saveServers } from "../servers";
import { shareFiles, shareText } from "../share";
import { resetSessionsForTests } from "../session";
import { clearToken, setToken } from "../tokens";
import { FakeServer } from "./fake-server";

const HOST = "chat.example.com";
const BASE = `https://${HOST}`;
const schedule = Notifications.scheduleNotificationAsync as jest.Mock;
const titles = () => schedule.mock.calls.map(([n]) => n.content.title);
let server: FakeServer;
let replies: ReturnType<typeof setInterval>;

beforeEach(async () => {
  await resetDbForTests();
  forgetEngine(HOST);
  schedule.mockClear();
  await saveServers([{ id: "s1", url: BASE, label: "Home" }]);
  await setToken(HOST, "token");
  // Background work needs a token, which only versions before 0.14 give us.
  server = new FakeServer("0.6.30");
  server.addChat("abc1", Math.floor(Date.now() / 1000), [
    { id: "u1", role: "user", content: "hi", parentId: null },
    { id: "a1", role: "assistant", content: "hello", parentId: "u1", done: true },
  ]);
  global.fetch = jest.fn(async (url: string, init: any = {}) => {
    const r = await server.transport().request(url.slice(BASE.length), {
      method: init.method,
      body: init.body && JSON.parse(init.body),
    });
    return { status: r.status, ok: r.status < 400, text: async () => JSON.stringify(r.json) };
  }) as any;
  replies = setInterval(() => {
    if (server.runningTasks.abc1?.length) server.finishReply("abc1");
  }, 50);
});
afterEach(() => clearInterval(replies));

it("sends queued messages in order, announces the reply and saves the chat", async () => {
  await enqueue(HOST, { chatId: "abc1", body: { uiText: "one" } });
  await enqueue(HOST, { chatId: "abc1", body: { uiText: "two" } });
  await runInBackground();

  expect(await listOutbox(HOST)).toEqual([]);
  expect(server.userMessages("abc1").map((m) => m.content)).toEqual(["hi", "one", "two"]);
  expect(titles()).toEqual([
    "Queued message sent",
    "2 queued messages sent",
    "Your reply is ready",
  ]);
  const { identifier, content } = schedule.mock.calls.at(-1)[0];
  expect(identifier).toBe(`sent-${HOST}`);
  expect(parseTarget(content.data)).toEqual({ screen: "chat", serverId: "s1", chatId: "abc1" });
  expect(JSON.stringify(schedule.mock.calls)).not.toMatch(/"one"|"two"|hello/);
  expect((await getCacheIndex()).map((c) => c.id)).toEqual(["abc1"]);
});

it("works on 0.14 with the session the user allowed", async () => {
  await clearToken(HOST);
  const session = { id: "s", access: "a", accessExpiresAt: 9e9, refresh: "r", renewedAt: 0 };
  await SecureStore.setItemAsync(`session.${HOST}`, JSON.stringify(session));
  resetSessionsForTests();
  server.version = "0.14.3";
  await enqueue(HOST, { chatId: "abc1", body: { uiText: "one" } });
  await runInBackground();
  expect(await listOutbox(HOST)).toEqual([]);
  expect(titles()).toEqual(["Queued message sent", "Your reply is ready"]);
  await SecureStore.deleteItemAsync(`session.${HOST}`);
  resetSessionsForTests();
});

it("points to the outbox when a message can't be sent", async () => {
  await enqueue(HOST, { chatId: "dead", body: { uiText: "lost" } });
  await runInBackground();
  expect(titles()).toEqual(["A message couldn’t be sent"]);
  expect(await listOutbox(HOST)).toMatchObject([{ status: "failed" }]);
});

it("leaves servers without a token alone", async () => {
  await clearToken(HOST);
  await enqueue(HOST, { chatId: "abc1", body: { uiText: "one" } });
  await runInBackground();
  expect(global.fetch).not.toHaveBeenCalled();
  expect(await listOutbox(HOST)).toHaveLength(1);
});

it("ignores malformed notification data", () => {
  expect(parseTarget(undefined)).toBeNull();
  expect(parseTarget({ screen: "chat", serverId: "s1", chatId: "../x" })).toBeNull();
});

it("adds the title to a shared page", () => {
  const webUrl = "https://a.example/x";
  expect(shareText({ text: webUrl, webUrl, meta: { title: "News" } })).toBe(`News\n${webUrl}`);
  expect(shareText({ text: `See ${webUrl}`, webUrl })).toBe(`See ${webUrl}`);
  expect(shareText({ text: null })).toBe("");
});

it("takes only files it has a copy of", () => {
  const files = [
    { path: "file:///cache/shared/1/50% off #1.png", fileName: "50% off #1.png", mimeType: null },
    { path: "content://other.app/2", fileName: "2.png", mimeType: "image/png" },
  ];
  expect(shareFiles(files)).toEqual([
    {
      uri: "file:///cache/shared/1/50%25 off %231.png",
      name: "50% off #1.png",
      type: "application/octet-stream",
    },
  ]);
});
