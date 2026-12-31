# Privacy Policy

Last updated: 2026-12-30

This project, "Open WebUI Client", is an open-source mobile application. We care about user privacy and designed the app with an offline-first architecture.

## What we collect

- We do not collect analytics or telemetry by default.
- We do not transmit any data to our own servers.

## What the app does on your device

- Stores configuration, cached conversations and queued messages locally on your device, and authentication tokens in the system's secure storage (Keychain on iOS, Keystore-encrypted storage on Android). This data remains on-device unless you explicitly remove it or uninstall the app.
- May request device permissions (e.g., microphone, camera, location) to enable features surfaced by the embedded web app, and to show notifications. Permission prompts are system-managed and optional.

## What is sent over the network

- If you allow it to work while closed, the app gets its own session on your server, listed there under your account. It ends when you turn this off, sign out or remove the server.
- When you connect to an Open WebUI instance, data is exchanged directly between your device and that server (which you choose and control). This includes requests initiated by you within the app/WebView.
- Offline messages are queued on-device and sent to your chosen server once connectivity resumes. For servers that support it, this and refreshing saved chats can also happen while the app is closed.
- Notifications are created on your device, not sent through a push service, and don't contain chat text.
- Text you share to the app from other apps is placed in a new chat, and is sent only when you press send.

## Third parties

- We do not embed third‑party analytics SDKs.
- Any data shared is between your device and the Open WebUI server(s) you configure.

## Security

- Authentication tokens are kept in the system's secure storage. Cached conversations and queued messages are in the app's private storage and are not separately encrypted.
- Removing a server deletes its token, saved chats and queued messages from the device. The sign-in cookies of the embedded browser are kept until you sign out or uninstall the app.
- Use HTTPS endpoints for your Open WebUI servers to protect data in transit.

## Your choices

- You can remove servers and their associated data from within the app.
- You can revoke device permissions at any time from system settings.
- You can uninstall the app to remove all local data.

## Contact

- To report a privacy concern, please open a GitHub issue or (preferably) a private security advisory as described in `SECURITY.md`.
