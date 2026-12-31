import { BACKGROUND_REPLY_POLL_MS, BACKGROUND_SEND_BUDGET_MS } from "./constants";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";
import { migrateLegacyData } from "./migrate";
import { notify } from "./notifications";
import { listOutbox } from "./outbox";
import { isReplyFinished } from "./send";
import { getEngine, type ServerEngine } from "./server-engine";
import { hasNativeAccess } from "./session";
import { getServers } from "./servers";
import { getTransport } from "./transport";
import { ServerItem } from "./types";

/**
 * Sends queued messages and refreshes saved chats for every server we can reach without its web
 * page, which doesn't run now. From Open WebUI 0.14 the user has to allow that first.
 */
export async function runInBackground(): Promise<void> {
  await migrateLegacyData();
  const seen = new Set<string>();
  for (const server of await getServers()) {
    const engine = getEngine(server.url);
    if (!engine || seen.has(engine.host)) continue;
    seen.add(engine.host);
    if (!(await hasNativeAccess(engine.host))) continue;
    try {
      await engine.checkConnection();
      if (engine.getState().connection !== "online") continue;
      await deliver(engine, server);
      await engine.autoSync();
    } catch (e) {
      logWarn("background", "server skipped", { error: getErrorMessage(e) });
    }
  }
}

/** Sends what is waiting, staying around for replies so that follow-ups can go too. */
async function deliver(engine: ServerEngine, server: ServerItem): Promise<void> {
  const queued = (await listOutbox(engine.host)).filter((i) => i.status === "pending");
  if (!queued.length) return;
  const name = server.label || engine.host;
  const deadline = Date.now() + BACKGROUND_SEND_BUDGET_MS;
  let announced = 0;

  for (;;) {
    await engine.drainNow();
    const left = new Map((await listOutbox(engine.host)).map((i) => [i.id, i]));
    const sent = queued.filter((i) => !left.has(i.id));
    const waiting = queued.filter((i) => left.get(i.id)?.status === "pending");
    const chatId = sent.at(-1)?.chatId;

    // Say so right away: the system may stop us before the reply is there.
    if (chatId && sent.length > announced) {
      announced = sent.length;
      await notify({
        id: `sent-${engine.host}`,
        title: sent.length === 1 ? "Queued message sent" : `${sent.length} queued messages sent`,
        body: name,
        target: { screen: "chat", serverId: server.id, chatId },
      });
    }

    const api = await getTransport(server.url);
    const online = engine.getState().connection === "online" && api?.kind === "native";
    const finished =
      online &&
      (await Promise.all(
        [...new Set(sent.map((i) => i.chatId))].map((c) => isReplyFinished(api, c))
      ));
    if (finished && finished.every(Boolean) && !waiting.length) {
      if (chatId) {
        await notify({
          id: `sent-${engine.host}`,
          title: "Your reply is ready",
          body: name,
          target: { screen: "chat", serverId: server.id, chatId },
        });
      }
      break;
    }
    if (!online || Date.now() + BACKGROUND_REPLY_POLL_MS > deadline) break;
    await new Promise((r) => setTimeout(r, BACKGROUND_REPLY_POLL_MS));
  }

  const failed = (await listOutbox(engine.host)).filter(
    (i) => i.status === "failed" && queued.some((q) => q.id === i.id)
  );
  if (failed.length) {
    await notify({
      id: `failed-${engine.host}`,
      title: failed.length === 1 ? "A message couldn’t be sent" : "Some messages couldn’t be sent",
      body: `${name}: tap to review`,
      target: { screen: "outbox", serverId: server.id },
    });
  }
}
