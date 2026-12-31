import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { cacheApiResponse, getCacheIndex } from "../cache";
import { resetDbForTests } from "../db";
import { enqueue, listOutbox } from "../outbox";
import { getServers, parseAddress, removeServer, saveServers } from "../servers";
import { STORAGE_KEYS } from "../storage-keys";
import { getToken, setToken } from "../tokens";

jest.mock("@react-native-community/netinfo", () => ({ addEventListener: jest.fn() }));

beforeEach(async () => {
  resetDbForTests();
  (SecureStore as any).__reset();
  await AsyncStorage.clear();
});

describe("tokens", () => {
  it("moves a plaintext token into secure storage", async () => {
    await AsyncStorage.setItem(STORAGE_KEYS.authToken("h:8080"), "legacy");
    expect(await getToken("h:8080")).toBe("legacy");
    expect(await AsyncStorage.getItem(STORAGE_KEYS.authToken("h:8080"))).toBeNull();
    expect(await getToken("h:8080")).toBe("legacy");
  });
});

describe("removeServer", () => {
  const host = "a.example.com";
  const seed = async () => {
    await setToken(host, "secret");
    await enqueue(host, { chatId: "c", body: { uiText: "x" } });
    await cacheApiResponse(host, {
      url: `https://${host}/api/v1/chats/abc`,
      capturedAt: 1,
      data: { id: "abc" },
    });
  };

  it("deletes everything stored for the server", async () => {
    await saveServers([{ id: "1", url: `https://${host}` }]);
    await seed();
    await removeServer("1");
    expect(await getServers()).toEqual([]);
    expect(await getToken(host)).toBeNull();
    expect(await listOutbox(host)).toEqual([]);
    expect(await getCacheIndex()).toEqual([]);
  });

  it("keeps the data while another entry uses the same host", async () => {
    await saveServers([
      { id: "1", url: `https://${host}` },
      { id: "2", url: `https://${host}` },
    ]);
    await seed();
    await removeServer("1");
    expect(await getToken(host)).toBe("secret");
    expect(await listOutbox(host)).toHaveLength(1);
  });
});

describe("parseAddress", () => {
  it.each([
    ["chat.example.com", ["https://chat.example.com"]],
    [" https://chat.example.com/ ", ["https://chat.example.com"]],
    ["192.168.1.5:3000", ["https://192.168.1.5:3000", "http://192.168.1.5:3000"]],
    ["homeserver:3000", ["https://homeserver:3000", "http://homeserver:3000"]],
    ["localhost:8080", ["https://localhost:8080", "http://localhost:8080"]],
    ["http://10.0.0.2", ["http://10.0.0.2"]],
  ])("%s", (input, candidates) => {
    expect(parseAddress(input)).toMatchObject({ ok: true, candidates });
  });

  it.each(["", "not a url", "ftp://x.com", "http://chat.example.com"])("rejects %p", (input) => {
    expect(parseAddress(input).ok).toBe(false);
  });
});
