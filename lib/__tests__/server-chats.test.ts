import { findServerChats, mergeChats } from "../server-chats";

const HOST = "chat.example.com";
const api = (status: number, json: unknown) => {
  const request = jest.fn(async (_path: string) => ({ status, json }));
  return { kind: "native" as const, request };
};

it("searches the server, or lists the latest chats", async () => {
  const server = api(200, [{ id: "a", title: "Trip", updated_at: 1_700_000_000 }, null]);
  expect(await findServerChats(server, HOST, " night & day ")).toEqual([
    { key: `${HOST}/a`, host: HOST, id: "a", title: "Trip", updatedAt: 1_700_000_000_000 },
  ]);
  expect(server.request).toHaveBeenLastCalledWith(
    "/api/v1/chats/search?text=night%20%26%20day&page=1"
  );
  await findServerChats(server, HOST, "");
  expect(server.request.mock.lastCall?.[0]).toContain("/api/v1/chats/?page=1");
  await expect(findServerChats(api(401, {}), HOST, "")).rejects.toThrow("401");
});

it("lists each chat once, newest first, with the server's title", () => {
  const chat = (id: string, title: string, updatedAt: number) => ({
    key: `${HOST}/${id}`,
    host: HOST,
    id,
    title,
    updatedAt,
  });
  const merged = mergeChats([chat("a", "Old name", 1), chat("b", "B", 2)], [chat("a", "A", 3)]);
  expect(merged.map((c) => c.title)).toEqual(["A", "B"]);
});
