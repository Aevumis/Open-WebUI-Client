import * as constants from "../constants";
import {
  cacheApiResponse,
  clearHostCache,
  getCacheIndex,
  readCachedEntry,
  searchCache,
} from "../cache";
import { resetDbForTests } from "../db";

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
