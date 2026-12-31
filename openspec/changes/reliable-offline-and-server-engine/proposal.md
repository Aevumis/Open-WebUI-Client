## Why

Queued messages were posted without a model or history and deleted after 10 failures, incremental sync missed new chats because it read seconds as milliseconds, and tokens were stored in plain text. Open WebUI 0.14 also moved to cookie sessions, which leaves no token to capture. The logic was spread over the screens and an untyped injected script, with no checks on pull requests.

## What Changes

- Queued messages become full completion requests in their own chat, are sent once, and are never deleted by the app
- Sync handles seconds, pinned and foldered chats, and reports failures
- One engine per server decides about connectivity, sync and sending
- Requests run natively with a token, or inside the signed-in page
- Chats and the outbox move to SQLite, tokens to secure storage; removing a server wipes its data
- One-field connect, last server reopened, saved chats when unreachable, outbox screen
- The page script is typed, compiled and validated at the bridge
- **BREAKING** (internal): existing local data is migrated on first launch and can't be read by older versions

## Capabilities

### New Capabilities
- `contract-testing`: checks against real Open WebUI servers
- `background-delivery`: background sync and sending, with notifications
- `share-to-chat`: text shared from other apps

### Modified Capabilities
- `server-management`, `webview-integration`, `offline-message-queue`, `conversation-sync`, `conversation-cache`, `offline-browsing`, `app-shell`

## Impact

New native modules require a new native build. On iOS the share extension is a second target (`com.aevumis.openwebuiclient` plus a suffix) with an app group, so it needs its own provisioning profile. Offline attachments are not included.
