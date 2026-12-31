import { NetworkError, type ApiRequest, type Transport } from "../transport";

type Json = any;

/** In-memory Open WebUI with the parts of its chat API we rely on. Times are epoch seconds. */
export class FakeServer {
  chats: Record<string, Json> = {};
  pinned: string[] = [];
  runningTasks: Record<string, string[]> = {};
  signedIn = true;
  /** Return a response to override a request, or "drop" to handle it but lose the response. */
  intercept: (path: string, init: ApiRequest) => { status: number; json: Json } | "drop" | null =
    () => null;
  log: string[] = [];
  completions: Json[] = [];

  constructor(public version = "0.14.3") {}

  addChat(id: string, updatedAt: number, messages: Json[] = [], extra: Json = {}) {
    const map = Object.fromEntries(messages.map((m) => [m.id, { childrenIds: [], ...m }]));
    this.chats[id] = {
      id,
      title: `Chat ${id}`,
      updated_at: updatedAt,
      created_at: updatedAt,
      chat: {
        models: ["model-a"],
        history: { messages: map, currentId: messages.at(-1)?.id ?? null },
        ...extra,
      },
    };
  }

  userMessages(chatId: string): Json[] {
    return Object.values<Json>(this.chats[chatId].chat.history.messages).filter(
      (m) => m.role === "user"
    );
  }

  transport(): Transport {
    return {
      kind: "native",
      request: async (path, init = {}) => {
        const { method = "GET" } = init;
        this.log.push(`${method} ${path}`);
        const override = this.intercept(path, init);
        if (override && override !== "drop") return override;
        const res = structuredClone(this.handle(method, path, structuredClone(init.body) as Json));
        if (override === "drop") throw new NetworkError("Connection lost");
        return res;
      },
    };
  }

  private handle(method: string, path: string, body: Json): { status: number; json: Json } {
    const ok = (json: Json) => ({ status: 200, json });
    const url = new URL(path, "http://fake");
    if (url.pathname === "/api/version") return ok({ version: this.version });
    if (!this.signedIn) return { status: 401, json: { detail: "401 Unauthorized" } };
    if (url.pathname === "/api/v1/auths/") return ok({ id: "me" });
    const listed = (c: Json) => ({ id: c.id, title: c.title, updated_at: c.updated_at });
    if (url.pathname === "/api/v1/chats/pinned") {
      return ok(this.pinned.map((id) => listed(this.chats[id])));
    }
    if (url.pathname === "/api/v1/chats/") {
      const page = Number(url.searchParams.get("page"));
      const all = Object.values(this.chats)
        .filter((c) => !this.pinned.includes(c.id))
        .sort((a, b) => b.updated_at - a.updated_at);
      return ok(all.slice((page - 1) * 60, page * 60).map(listed));
    }
    const task = url.pathname.match(/^\/api\/tasks\/chat\/(.+)$/);
    if (task) return ok({ task_ids: this.runningTasks[task[1]!] ?? [] });
    const chatId = url.pathname.match(/^\/api\/v1\/chats\/([^/]+)$/)?.[1];
    if (chatId) {
      const chat = this.chats[chatId];
      if (!chat) return { status: 401, json: { detail: "Not found" } };
      if (method === "POST") chat.chat = { ...chat.chat, ...body.chat };
      return ok(chat);
    }
    if (method === "POST" && url.pathname === "/api/chat/completions") return this.complete(body);
    return { status: 404, json: { detail: "Not Found" } };
  }

  private complete(body: Json): { status: number; json: Json } {
    if (!body.model) return { status: 400, json: { detail: "Model not found" } };
    this.completions.push(body);
    const { history } = this.chats[body.chat_id].chat;
    if (this.version >= "0.9" || this.version.startsWith("0.14")) {
      const user = body.user_message;
      if (user.parentId && !history.messages[user.parentId]) {
        return { status: 409, json: { detail: "Parent message no longer exists." } };
      }
      history.messages[user.id] ??= user;
      history.messages[user.parentId]?.childrenIds.push(user.id);
      history.messages[body.id] = {
        id: body.id,
        parentId: user.id,
        childrenIds: [],
        role: "assistant",
        content: "",
        done: false,
        timestamp: Math.floor(Date.now() / 1000),
      };
      history.currentId = body.id;
    }
    this.runningTasks[body.chat_id] = ["task"];
    return { status: 200, json: { status: true } };
  }

  finishReply(chatId: string) {
    const { history } = this.chats[chatId].chat;
    const reply = history.messages[history.currentId];
    reply.content = "reply";
    if (this.version.startsWith("0.14")) reply.done = true;
    this.runningTasks[chatId] = [];
  }
}
