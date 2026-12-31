## Context

Open WebUI's chat API differs between versions. From 0.9 the server stores the user message; before that the client must. From 0.14 browser sessions are httpOnly cookies renewed by the page, and the server refuses to turn them into bearer tokens.

## Decisions

- **Two transports behind one interface.** Native fetch where a token exists, fetch inside the page otherwise. We don't try to extract cookies: the server is designed to prevent that.
- **An app session on 0.14.** Open WebUI offers native apps a session of their own through PKCE. It requires a loopback redirect, which the WebView intercepts, so no local server runs. Refresh tokens work once and reuse ends the session, so the request id of a renewal is stored before it is sent.
- **Sending is keyed on the reply id**, chosen when the message is queued. Checking the user message instead would treat an offline "regenerate" as already sent.
- **Failed messages stay** until the user acts. Losing what someone wrote is worse than a full outbox.
- **SQLite** instead of JSON files, for atomic writes and message-text search (trigram index, works across languages).
- **Contract tests** run on 0.14.3 and 0.6.30, one version for each protocol.

- **Background work runs inside a headless task on Android.** React Native stops timers while no screen is visible, and `fetch` needs one to return. A small native module starts the headless task, because React Native offers no way to do that from JavaScript.
- **Local notifications only.** The push entitlement that `expo-notifications` adds is removed, so no push-enabled profile is needed.
- **Shared text is pasted** into the composer. Inserting several lines any other way loses the text on 0.6.

## Risks

- The page script depends on Open WebUI's markup. The contract tests detect changes only for the versions they run.
- Administrators can disable app sessions on 0.14 (`ENABLE_BEARER_SESSIONS=False`). Then nothing can sync or send unless the page is open.
