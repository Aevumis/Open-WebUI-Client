jest.mock("expo-file-system/legacy", () => ({
  documentDirectory: "file:///docs/",
  readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(),
}));
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import { getCacheIndex, searchCache } from "../cache";
import { resetDbForTests } from "../db";
import { migrateChatCache, migrateOutbox } from "../migrate";
import { listOutbox } from "../outbox";

const HOST = "chat.example.com";
const read = FileSystem.readAsStringAsync as jest.Mock;

beforeEach(async () => {
  await resetDbForTests();
  await AsyncStorage.clear();
});

it("moves queued messages, without duplicates if it is interrupted", async () => {
  const old = [{ id: "m1", chatId: "c1", body: { uiText: "hello" }, createdAt: 1 }];
  await AsyncStorage.setItem(`outbox:${HOST}`, JSON.stringify(old));
  (AsyncStorage.removeItem as jest.Mock).mockRejectedValueOnce(new Error("killed"));
  await expect(migrateOutbox()).rejects.toThrow("killed");
  await migrateOutbox();

  expect(await listOutbox(HOST)).toMatchObject([{ id: "m1", chatId: "c1", status: "pending" }]);
  expect(await AsyncStorage.getItem(`outbox:${HOST}`)).toBeNull();
});

it("imports saved chats and skips unreadable files", async () => {
  const files: Record<string, string> = {
    "index.json": JSON.stringify({
      a: { host: HOST, id: "aaaa-1" },
      b: { host: HOST, id: "bbbb-2" },
    }),
    [`${HOST}/conversations/aaaa-1.json`]: JSON.stringify({
      url: `https://${HOST}/api/v1/chats/aaaa-1`,
      capturedAt: 1,
      data: {
        id: "aaaa-1",
        title: "Trip",
        updated_at: 1700000000,
        chat: {
          history: {
            currentId: "u",
            messages: { u: { id: "u", role: "user", content: "Lisbon" } },
          },
        },
      },
    }),
    [`${HOST}/conversations/bbbb-2.json`]: "{",
  };
  read.mockImplementation(async (path: string) => {
    const file = files[path.split("openwebui-cache/")[1]!];
    if (file === undefined) throw new Error("missing");
    return file;
  });
  await migrateChatCache();
  expect((await getCacheIndex()).map((c) => c.id)).toEqual(["aaaa-1"]);
  expect((await searchCache("lisbon")).map((c) => c.id)).toEqual(["aaaa-1"]);
});
