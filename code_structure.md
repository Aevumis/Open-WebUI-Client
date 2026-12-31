# Code structure

Open WebUI Client is an Expo app that shows an Open WebUI server in a WebView and adds offline support: chats are saved on the device, and messages written offline are sent later.

```
index.js             Entry point; also loaded when the system starts the app in the background
app/                 Screens (Expo Router)
  index.tsx          Migrates old data, then opens the last server or the server list
  servers.tsx        Connect to, configure and remove servers
  client.tsx         The WebView, or saved chats when the server can't be reached
  outbox.tsx         View, edit, retry and delete queued messages
  offline.tsx        Saved chats; offline/view.tsx shows one
components/
  OpenWebUIView.tsx  The WebView and its bridge to the engine
  ChatList.tsx       Searchable saved chats
  ui.tsx             Buttons and the screen header
  ShareReceiver.tsx  Takes text shared from other apps
plugins/             Expo config plugins
hooks/useServerEngine.ts  Engine state for React
lib/                 Logic without UI, see lib/README.md
page/install.ts      Script that runs inside the Open WebUI page
contract/            Tests against real Open WebUI servers
webui-sw/            Optional service worker that server admins can deploy
```

## How it fits together

```
screens ── useEngineState ──> ServerEngine (one per server)
                               ├─ reachability   is the server there?
                               ├─ sync ──> cache ──┐
                               └─ outbox ─> send   ├─> SQLite
                                     │      outbox ┘
                                     └─ transport: native fetch, or fetch inside the page
WebView page (page/install.ts) ── bridge.ts ──> OpenWebUIView ──> engine
```

**Sessions.** Before 0.14, Open WebUI exposes a token to its page; we capture it, keep it in secure storage and make requests natively. From 0.14 the session is a cookie that the page itself renews and that can't be read, so requests run inside the page, unless the user has allowed the app its own session (`lib/session.ts`). If a token is rejected, the engine tries the page before asking for a sign-in.

**Sending a queued message.** `send.ts` reads the chat, adds the message after its latest reply, and starts a completion that the server saves by itself. The message and reply ids are chosen when it is queued. If a response is lost, the next attempt sees whether the reply exists instead of sending again. From 0.9 the server stores the message; before that we update the chat first.

**The page script.** It is TypeScript, compiled to a string by `npm run build:page` (CI checks that it is current). Messages from the page carry a random value per WebView and are validated in `bridge.ts`. It depends on Open WebUI's markup (`#chat-input`, `#send-message-button`), which the contract tests cover.

**In the background.** The system runs `lib/background.ts` now and then while the app is closed. No page is loaded then, so it only covers servers with a captured token or an app session.

## Conventions

- Behaviour changes go through `openspec/changes/`.
- `writeTx` in `db.ts` is not re-entrant: don't call it inside itself.
- Open WebUI's timestamps are in seconds; convert with `toEpochMs`.
- Logs below `warn` are off in release builds. Never log tokens or message text.
