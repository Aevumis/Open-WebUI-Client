import { OUTBOX_MAX_RETRIES } from "../constants";
import { resetDbForTests } from "../db";
import {
  countOutbox,
  drain,
  editOutboxItem,
  enqueue,
  listOutbox,
  retryOutboxItem,
} from "../outbox";
import { FakeServer } from "./fake-server";

const HOST = "chat.example.com";
const NOW = Math.floor(Date.now() / 1000);
const history = [
  { id: "u1", role: "user", content: "hi", parentId: null, childrenIds: ["a1"] },
  { id: "a1", role: "assistant", content: "hello", parentId: "u1", done: true },
];

beforeEach(() => resetDbForTests());

describe.each(["0.14.3", "0.6.30"])("sending queued text to Open WebUI %s", (version) => {
  let server: FakeServer;
  beforeEach(() => {
    server = new FakeServer(version);
    server.addChat("c1", NOW, history);
  });

  it("adds the message to the end of its own chat with a model and context", async () => {
    await enqueue(HOST, { chatId: "c1", body: { uiText: "queued" } });
    expect(await drain(HOST, server.transport())).toEqual({ sent: 1, failed: 0 });

    const sent = server.userMessages("c1").at(-1);
    expect(sent).toMatchObject({ content: "queued", parentId: "a1" });
    const body = server.completions[0];
    expect(body).toMatchObject({ model: "model-a", chat_id: "c1" });
    expect(body.session_id).toBeTruthy();
    if (version === "0.6.30") {
      // This server uses exactly the messages it is given.
      expect(body.messages.map((m: any) => m.content)).toEqual(["hi", "hello", "queued"]);
    }
    expect(await listOutbox(HOST)).toEqual([]);
  });

  it.each(["/api/chat/completions", "/api/v1/chats/c1"])(
    "does not post twice when the response from %s is lost",
    async (path) => {
      await enqueue(HOST, { chatId: "c1", body: { uiText: "once" } });
      let dropped = false;
      server.intercept = (p, init) => {
        if (dropped || p !== path || init.method !== "POST") return null;
        dropped = true;
        return "drop";
      };
      await drain(HOST, server.transport());
      await drain(HOST, server.transport());

      expect(server.userMessages("c1").filter((m) => m.content === "once")).toHaveLength(1);
      expect(server.completions).toHaveLength(1);
      expect(await listOutbox(HOST)).toEqual([]);
    }
  );

  it("sends a second message only after the first has its reply", async () => {
    await enqueue(HOST, { chatId: "c1", body: { uiText: "one" }, createdAt: 1 });
    await enqueue(HOST, { chatId: "c1", body: { uiText: "two" }, createdAt: 2 });
    const api = server.transport();

    expect((await drain(HOST, api)).sent).toBe(1);
    expect((await drain(HOST, api)).sent).toBe(0); // reply still running
    server.finishReply("c1");
    expect((await drain(HOST, api)).sent).toBe(1);

    const two = server.userMessages("c1").at(-1);
    expect(two.content).toBe("two");
    expect(server.chats.c1.chat.history.messages[two.parentId].content).toBe("reply");
  });

  it("keeps a message whose chat was deleted, marked as failed", async () => {
    await enqueue(HOST, { chatId: "gone", body: { uiText: "keep me" } });
    expect((await drain(HOST, server.transport())).failed).toBe(1);
    const [item] = await listOutbox(HOST);
    expect(item).toMatchObject({ status: "failed", body: { uiText: "keep me" } });
    expect(item!.lastError).toMatch(/no longer exists/);
  });
});

describe("outbox", () => {
  const server = () => {
    const s = new FakeServer();
    s.addChat("c1", NOW, history);
    s.addChat("c2", NOW, history);
    return s;
  };

  it("never deletes a message, however often the server fails", async () => {
    const s = server();
    s.intercept = () => ({ status: 500, json: { detail: "boom" } });
    await enqueue(HOST, { chatId: "c1", body: { uiText: "important" } });
    const clock = jest.spyOn(Date, "now");
    let now = 1_800_000_000_000;
    for (let i = 0; i < OUTBOX_MAX_RETRIES + 5; i++) {
      clock.mockReturnValue((now += 3_600_000));
      await drain(HOST, s.transport());
    }
    clock.mockRestore();
    const [item] = await listOutbox(HOST);
    expect(item).toMatchObject({ status: "failed", tries: OUTBOX_MAX_RETRIES, lastError: "boom" });

    s.intercept = () => null;
    await retryOutboxItem(item!.id);
    expect((await drain(HOST, s.transport())).sent).toBe(1);
  });

  it("waits before retrying", async () => {
    const s = server();
    s.intercept = () => ({ status: 503, json: null });
    await enqueue(HOST, { chatId: "c1", body: { uiText: "x" } });
    await drain(HOST, s.transport());
    s.log = [];
    await drain(HOST, s.transport());
    expect(s.log).toEqual([]);
  });

  it("stops without using up retries when signed out", async () => {
    const s = server();
    s.signedIn = false;
    await enqueue(HOST, { chatId: "c1", body: { uiText: "x" } });
    expect(await drain(HOST, s.transport())).toMatchObject({ stopped: "auth" });
    expect((await listOutbox(HOST))[0]).toMatchObject({ status: "pending", tries: 0 });
  });

  it("carries on with other chats after one fails", async () => {
    const s = server();
    await enqueue(HOST, { chatId: "gone", body: { uiText: "a" }, createdAt: 1 });
    await enqueue(HOST, { chatId: "c2", body: { uiText: "b" }, createdAt: 2 });
    expect(await drain(HOST, s.transport())).toEqual({ sent: 1, failed: 1 });
    expect(await countOutbox(HOST)).toEqual({ pending: 0, failed: 1 });
  });

  it("sends to different chats at the same time", async () => {
    const s = server();
    for (const c of ["p1", "p2", "p3"]) {
      s.addChat(c, NOW, history);
      await enqueue(HOST, { chatId: c, body: { uiText: "x" } });
    }
    const inner = s.transport();
    let now = 0;
    let most = 0;
    const request: typeof inner.request = async (path, init) => {
      if (!path.endsWith("/completions")) return inner.request(path, init);
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 20));
      return inner.request(path, init).finally(() => now--);
    };
    expect(await drain(HOST, { ...inner, request })).toEqual({ sent: 3, failed: 0 });
    expect(most).toBe(3);
  });

  it("does not send twice when drains overlap", async () => {
    const s = server();
    await enqueue(HOST, { chatId: "c1", body: { uiText: "x" } });
    await Promise.all([drain(HOST, s.transport()), drain(HOST, s.transport())]);
    expect(s.completions).toHaveLength(1);
  });

  it("replays a captured request with its own ids and options", async () => {
    const s = server();
    const user_message = { id: "u2", role: "user", content: "hey", parentId: "a1" };
    await enqueue(HOST, {
      chatId: "c1",
      body: { model: "model-b", id: "a2", user_message, features: { web_search: true } },
    });
    await drain(HOST, s.transport());
    expect(s.completions[0]).toMatchObject({
      model: "model-b",
      id: "a2",
      user_message: { id: "u2" },
      features: { web_search: true },
    });
  });

  it("sends a queued regenerate even though its user message already exists", async () => {
    const s = server();
    await enqueue(HOST, {
      chatId: "c1",
      body: { model: "model-a", id: "a1-again", user_message: history[0] },
    });
    expect((await drain(HOST, s.transport())).sent).toBe(1);
    expect(s.completions).toHaveLength(1);
  });

  it("sends edited text", async () => {
    const s = server();
    await enqueue(HOST, { chatId: "c1", body: { uiText: "tpyo" } });
    await editOutboxItem((await listOutbox(HOST))[0]!.id, "typo");
    await drain(HOST, s.transport());
    expect(s.userMessages("c1").at(-1).content).toBe("typo");
  });
});
