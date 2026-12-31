# Library modules

Everything here is independent of the screens. `server-engine.ts` ties it together: there is one engine per server, and screens read its state and call it.

- **`server-engine.ts`**: whether the server is reachable, when to sync, when to send queued messages
- **`transport.ts`**: API requests, either natively with a token or through the signed-in page
- **`reachability.ts`**: asks the server whether it is there
- **`sync.ts`**: downloads new and changed chats
- **`outbox.ts`**: stores queued messages and decides what to send when
- **`send.ts`**: sends one queued message, without ever sending it twice
- **`cache.ts`**: saved chats and search
- **`db.ts`**: the SQLite database behind the cache and outbox
- **`migrate.ts`**: moves data from versions that used AsyncStorage and JSON files
- **`servers.ts`**, **`settings.ts`**, **`tokens.ts`**: configured servers, their settings, and their tokens (secure storage)
- **`session.ts`**: this app's own renewable session on Open WebUI 0.14 and later
- **`http.ts`**: requests with a deadline
- **`bridge.ts`**: messages between the app and the page, validated on arrival
- **`generated/page-script.ts`**: built from `page/install.ts` by `npm run build:page`; don't edit
- **`chat-content.ts`**: reads Open WebUI's chat format, including its timestamps in seconds
- **`background-task.ts`**, **`background.ts`**: what happens while the app is closed
- **`background-timers.ts`**: keeps timers, and so `fetch`, working then on Android, with `modules/background-timers`
- **`notifications.ts`**: local notifications and what tapping them opens
- **`share.ts`**: text shared from other apps, until it is in the composer
- **`mutex.ts`**: a lock that is not re-entrant, used for database writes
- **`theme.ts`**: shared colours

## Testing

- `npm test`: unit tests, against an in-memory server (`__tests__/fake-server.ts`). Needs Node 22.13 or later.
- `scripts/contract-test.sh v0.14.3`: the same code and the page script against a real Open WebUI. Needs Docker and Chrome.
