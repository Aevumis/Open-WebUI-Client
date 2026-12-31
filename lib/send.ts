import { chatUpdatedAt, contentText, messagePath, toEpochMs } from "./chat-content";
import { STALE_REPLY_MS } from "./constants";
import { uuid } from "./ids";
import { NetworkError, type ApiResponse, type Transport } from "./transport";
import { ChatCompletionRequest, ConversationData, MessageNode, OutboxBody } from "./types";

export type SendItem = {
  chatId: string;
  body: OutboxBody;
  createdAt: number;
  /** Fixed when queued, so a retry after a lost response can't post the message twice. */
  userMessageId: string;
  responseMessageId: string;
};

export type SendOutcome =
  | { kind: "sent" }
  | { kind: "wait" } // a reply is still being written in this chat
  | { kind: "offline"; error: string }
  | { kind: "auth" }
  | { kind: "retry"; error: string }
  | { kind: "failed"; error: string };

/** From 0.9 the server saves the user's message itself; before that the client had to. */
export function serverSavesMessages(version: unknown): boolean {
  const m = /^v?(\d+)\.(\d+)/.exec(typeof version === "string" ? version : "");
  // Unknown versions are assumed current.
  if (!m) return true;
  return Number(m[1]) > 0 || Number(m[2]) >= 9;
}

const isOk = (r: ApiResponse) => r.status >= 200 && r.status < 300;

function errorDetail(r: ApiResponse): string {
  const detail = (r.json as { detail?: unknown } | undefined)?.detail;
  return typeof detail === "string" && detail ? detail : `HTTP ${r.status}`;
}

function classify(r: ApiResponse): SendOutcome {
  if (r.status === 401) return { kind: "auth" };
  if (r.status === 408 || r.status === 429 || r.status >= 500) {
    return { kind: "retry", error: errorDetail(r) };
  }
  return { kind: "failed", error: errorDetail(r) };
}

/** true/false when the server tells us, null when it doesn't expose this. */
async function isReplyRunning(api: Transport, chatId: string): Promise<boolean | null> {
  const r = await api.request(`/api/tasks/chat/${chatId}`);
  const ids = (r.json as { task_ids?: unknown } | undefined)?.task_ids;
  return isOk(r) && Array.isArray(ids) ? ids.length > 0 : null;
}

/** Whether the latest reply in a chat is complete. */
export async function isReplyFinished(api: Transport, chatId: string): Promise<boolean> {
  try {
    const running = await isReplyRunning(api, chatId);
    if (running !== null) return !running;
    const { json } = await api.request(`/api/v1/chats/${chatId}`);
    const history = (json as ConversationData | undefined)?.chat?.history;
    const last = history?.currentId ? history.messages[history.currentId] : undefined;
    return last?.role === "assistant" && last.done === true;
  } catch {
    return false;
  }
}

/**
 * Sends one queued message the way the web app would: attached to the end of its chat, with a
 * reply generated in the background. Safe to call again with the same item after any failure.
 */
export async function sendQueued(api: Transport, item: SendItem): Promise<SendOutcome> {
  try {
    return await send(api, item);
  } catch (e) {
    if (e instanceof NetworkError) return { kind: "offline", error: e.message };
    throw e;
  }
}

async function send(api: Transport, item: SendItem): Promise<SendOutcome> {
  const chatPath = `/api/v1/chats/${item.chatId}`;
  const [chatRes, versionRes] = await Promise.all([
    api.request(chatPath),
    api.request("/api/version"),
  ]);
  if (chatRes.status === 401) {
    // Older servers also answer 401 for a chat that no longer exists.
    const session = await api.request("/api/v1/auths/");
    return isOk(session)
      ? { kind: "failed", error: "This chat no longer exists on the server." }
      : { kind: "auth" };
  }
  if (chatRes.status === 404 || (isOk(chatRes) && chatRes.json === null)) {
    return { kind: "failed", error: "This chat no longer exists on the server." };
  }
  if (!isOk(chatRes)) return classify(chatRes);
  const record = chatRes.json as
    | (ConversationData & { chat?: Record<string, unknown> })
    | undefined;
  if (!record?.chat) return { kind: "retry", error: "Unexpected response from the server" };

  if (!isOk(versionRes)) return classify(versionRes);
  const serverSaves = serverSavesMessages((versionRes.json as { version?: unknown })?.version);

  const captured = "uiText" in item.body ? null : (item.body as ChatCompletionRequest);
  const capturedUser = captured?.user_message as MessageNode | undefined;
  const userId = capturedUser?.id ?? item.userMessageId;
  const replyId = typeof captured?.id === "string" ? captured.id : item.responseMessageId;

  const history = record.chat.history ?? { messages: {} };
  const messages: Record<string, MessageNode> = { ...history.messages };
  const savedReply = messages[replyId];
  const savedUser = messages[userId] ?? (savedReply?.parentId && messages[savedReply.parentId]);

  // An earlier attempt may have got through even though we never saw the response. Go by the reply,
  // not the user's message: when regenerating, that message was there all along.
  if (savedReply) {
    if (savedReply.done || savedReply.error || contentText(savedReply.content)) {
      return { kind: "sent" };
    }
    if ((await isReplyRunning(api, item.chatId)) !== false) return { kind: "sent" };
  }

  if (!savedUser) {
    const last = history.currentId ? messages[history.currentId] : undefined;
    if (last?.role === "assistant" && last.done === false) {
      const running = await isReplyRunning(api, item.chatId);
      const startedAt = toEpochMs(last.timestamp) || chatUpdatedAt(record, 0);
      const stale = Date.now() - startedAt > STALE_REPLY_MS;
      if (running || (running === null && !stale)) return { kind: "wait" };
    }
  }

  const models = record.chat.models;
  const model =
    captured?.model ||
    (Array.isArray(models) && models.find((m): m is string => typeof m === "string" && !!m)) ||
    Object.values(messages)
      .reverse()
      .find((m) => m.role === "assistant" && m.model)?.model;
  if (!model) return { kind: "failed", error: "This chat has no model selected." };

  const text =
    captured === null
      ? (item.body as { uiText: string }).uiText
      : contentText(captured.messages?.filter((m) => m.role === "user").at(-1)?.content);
  const userMessage: MessageNode = savedUser || {
    ...(capturedUser ?? {
      content: text,
      models: [model],
      timestamp: Math.floor(item.createdAt / 1000),
    }),
    id: userId,
    role: "user",
    parentId: capturedUser?.parentId ?? history.currentId ?? null,
    childrenIds: [replyId],
  };
  if (!contentText(userMessage.content) && !userMessage.files) {
    return { kind: "failed", error: "The queued message is empty." };
  }

  if (!serverSaves && !savedUser) {
    const parent = userMessage.parentId ? messages[userMessage.parentId] : undefined;
    if (parent) {
      messages[parent.id] = { ...parent, childrenIds: [...(parent.childrenIds ?? []), userId] };
    }
    messages[userId] = userMessage;
    messages[replyId] = {
      id: replyId,
      parentId: userId,
      childrenIds: [],
      role: "assistant",
      content: "",
      done: false,
      model,
      timestamp: Math.floor(Date.now() / 1000),
    };
    const saveRes = await api.request(chatPath, {
      method: "POST",
      body: {
        chat: {
          models: [model],
          history: { ...history, messages, currentId: replyId },
          messages: messagePath(messages, replyId),
        },
      },
    });
    if (!isOk(saveRes)) return classify(saveRes);
  }

  // Servers that save messages rebuild the conversation themselves and only need the system prompt.
  const system = (record.chat.params as { system?: unknown } | undefined)?.system;
  const systemMessages =
    typeof system === "string" && system ? [{ role: "system" as const, content: system }] : [];
  const conversation = serverSaves
    ? []
    : messagePath(messages, userMessage.id).map((m) => ({ role: m.role, content: m.content }));

  const res = await api.request("/api/chat/completions", {
    method: "POST",
    body: {
      params: {},
      features: {},
      background_tasks: {},
      ...captured,
      stream: true,
      model,
      messages: captured?.messages ?? [...systemMessages, ...conversation],
      chat_id: item.chatId,
      id: replyId,
      // With a session id the server answers at once and writes the reply into the chat itself.
      session_id: uuid(),
      ...(serverSaves
        ? { parent_id: userMessage.parentId ?? null, user_message: userMessage }
        : {}),
    },
  });
  // 409: the message is already in the chat.
  if (isOk(res) || res.status === 409) return { kind: "sent" };
  return classify(res);
}
