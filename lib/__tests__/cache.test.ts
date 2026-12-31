import * as constants from "../constants";
import {
  cacheApiResponse,
  clearHostCache,
  getCacheIndex,
  packOldChats,
  readCachedEntry,
  searchCache,
} from "../cache";
import { getDb, resetDbForTests } from "../db";

const HOST = "a.example.com";
const put = (id: string, title: string, text: string, host = HOST, updated_at = 1_700_000_000) =>
  cacheApiResponse(host, {
    url: `https://${host}/api/v1/chats/${id}`,
    capturedAt: 1,
    data: {
      id,
      title,
      updated_at,
      chat: { history: { messages: { m: { id: "m", role: "user", content: text } } } },
    },
  });
const ids = async (q: string) => (await searchCache(q)).map((c) => c.id);

beforeEach(() => resetDbForTests());

it("replaces a chat instead of duplicating it", async () => {
  await put("a1", "Old", "one");
  await put("a1", "New", "two");
  const index = await getCacheIndex();
  expect(index).toHaveLength(1);
  expect(index[0]).toMatchObject({ title: "New", updatedAt: 1_700_000_000_000 });
  expect(await ids("one")).toEqual([]);
});

it("searches message text and titles, in any script, treating input literally", async () => {
  await put("a1", "Travel", 'Book the "Shinkansen" to 京都の旅館');
  await put("a2", "Recipes 100%", "Pasta");
  expect(await ids("shinkan")).toEqual(["a1"]);
  expect(await ids("京都の")).toEqual(["a1"]);
  expect(await ids('"Shinkansen" to')).toEqual(["a1"]);
  expect(await ids("recipes")).toEqual(["a2"]);
  expect(await ids("0%")).toEqual(["a2"]); // too short for the text index: titles only
  expect(await ids("OR")).toEqual([]);
});

it("clears one host without touching another", async () => {
  await put("a1", "Mine", "shared words");
  await put("b1", "Other", "shared words", "b.example.com");
  await clearHostCache(HOST);
  expect(await ids("shared words")).toEqual(["b1"]);
});

it("evicts the least recently read chats when over the size limit", async () => {
  const clock = jest.spyOn(Date, "now");
  const restore = Object.getOwnPropertyDescriptor(constants, "CACHE_MAX_SIZE_BYTES")!;
  Object.defineProperty(constants, "CACHE_MAX_SIZE_BYTES", { value: 3000, configurable: true });
  try {
    for (const [i, id] of ["a1", "a2"].entries()) {
      clock.mockReturnValue(1000 + i);
      await put(id, id, "x".repeat(1000));
    }
    clock.mockReturnValue(2000);
    await readCachedEntry(HOST, "a1");
    clock.mockReturnValue(3000);
    await put("a3", "a3", "x".repeat(1000));
    expect((await getCacheIndex()).map((c) => c.id).sort()).toEqual(["a1", "a3"]);
  } finally {
    clock.mockRestore();
    Object.defineProperty(constants, "CACHE_MAX_SIZE_BYTES", restore);
  }
});

it("finds only chats with the words next to each other, ignoring case", async () => {
  // Has every three-letter piece of "abcde", but not the word.
  await put("a1", "Pieces", "abcd bcde");
  await put("a2", "Whole", 'He said "ABCDE\\n"');
  expect(await ids("abcde")).toEqual(["a2"]);
  expect(await ids('"abcde\\n"')).toEqual(["a2"]);
  await put("a2", "Whole", "something else");
  expect(await ids("abcde")).toEqual([]);
});

it("stores each message once, compressed", async () => {
  const text = "The same sentence again. ".repeat(400);
  const m = { id: "m", role: "user" as const, content: text };
  await cacheApiResponse(HOST, {
    url: `https://${HOST}/api/v1/chats/a1`,
    capturedAt: 1,
    data: { id: "a1", chat: { title: "T", messages: { m }, history: { messages: { m } } } },
  });
  const row = await (await getDb()).getFirstAsync<any>("SELECT size, entry FROM chats");
  expect(row.size).toBeLessThan(text.length * 1.5);
  expect(row.entry.length).toBeLessThan(text.length / 10);
  const entry = await readCachedEntry(HOST, "a1");
  expect(entry?.data.chat).toEqual({ title: "T", history: { messages: { m } } });
});

it("converts chats from older versions, which can be read and searched before that too", async () => {
  await put("a1", "Travel", "Night train to Vienna");
  const db = await getDb();
  const entry = await readCachedEntry(HOST, "a1");
  // As version 1 of the database left it.
  await db.execAsync("DELETE FROM chats_fts");
  await db.runAsync("UPDATE chats SET packed = 0, entry = ?", [JSON.stringify(entry)]);
  const before = await getCacheIndex();
  expect(await ids("train to")).toEqual(["a1"]);
  expect(await ids("train from")).toEqual([]);

  await packOldChats();
  expect(await db.getFirstAsync("SELECT packed, typeof(entry) AS type FROM chats")).toMatchObject({
    packed: 1,
    type: "blob",
  });
  expect(await readCachedEntry(HOST, "a1")).toEqual(entry);
  expect(await ids("train to")).toEqual(["a1"]);
  expect(await getCacheIndex()).toEqual(before);
});
