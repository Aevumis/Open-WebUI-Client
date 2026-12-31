import AsyncStorage from "@react-native-async-storage/async-storage";
import { getCacheIndex, readCachedEntry } from "../cache";
import { resetDbForTests } from "../db";
import { setSettings } from "../settings";
import { getLastSyncTime, syncServer } from "../sync";
import { FakeServer } from "./fake-server";

const BASE = "https://chat.example.com";
const HOST = "chat.example.com";
const NOW = Math.floor(Date.now() / 1000);
// Real chat ids are UUIDs.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let server: FakeServer;
const sync = (opts = {}) => syncServer(BASE, HOST, server.transport(), opts);

beforeEach(async () => {
  resetDbForTests();
  await AsyncStorage.clear();
  await setSettings(HOST, { rps: 1000 });
  server = new FakeServer();
});

it("picks up a chat that changed since the last sync (timestamps are in seconds)", async () => {
  server.addChat(id(1), NOW - 100);
  server.addChat(id(2), NOW - 200);
  expect(await sync()).toEqual({ ok: true, downloaded: 2, failed: 0 });
  expect(await sync()).toEqual({ ok: true, downloaded: 0, failed: 0 });

  server.addChat(id(2), NOW + 5, [{ id: "m", role: "user", content: "new" }]);
  expect(await sync()).toEqual({ ok: true, downloaded: 1, failed: 0 });
  const entry = await readCachedEntry(HOST, id(2));
  expect(entry?.data.chat?.history?.messages.m?.content).toBe("new");
});

it("reports chats that failed and fetches them next time", async () => {
  server.addChat(id(1), NOW);
  server.addChat(id(2), NOW - 1);
  server.intercept = (p) => (p.endsWith(id(2)) ? { status: 500, json: null } : null);
  expect(await sync()).toEqual({ ok: true, downloaded: 1, failed: 1 });
  expect(await getLastSyncTime(HOST)).toBeNull();

  server.intercept = () => null;
  expect(await sync()).toEqual({ ok: true, downloaded: 1, failed: 0 });
  expect(await getLastSyncTime(HOST)).not.toBeNull();
});

it("includes pinned chats and respects the conversation limit", async () => {
  for (let i = 0; i < 130; i++) server.addChat(id(i), NOW - i);
  server.pinned = [id(129)];
  await setSettings(HOST, { limitConversations: 70 });
  expect(await sync()).toMatchObject({ downloaded: 71 });
  expect((await getCacheIndex()).some((c) => c.id === id(129))).toBe(true);
});

it("distinguishes signed out, unreachable and broken servers", async () => {
  server.signedIn = false;
  expect(await sync()).toMatchObject({ ok: false, reason: "auth" });
  server.signedIn = true;
  server.intercept = () => "drop";
  expect(await sync()).toMatchObject({ ok: false, reason: "offline" });
  server.intercept = () => ({ status: 500, json: null });
  expect(await sync()).toMatchObject({ ok: false, reason: "server" });
});

it("finishes on an empty account", async () => {
  expect(await sync()).toEqual({ ok: true, downloaded: 0, failed: 0 });
  expect(await getLastSyncTime(HOST)).not.toBeNull();
});
