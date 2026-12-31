# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project adheres to Semantic Versioning.

## [Unreleased]
- Initial setup of release workflow and documentation.

### Fixed
- Queued messages are sent to their own chat, with its model and history, and only once
- Queued messages that can't be sent are kept and shown, instead of deleted after 10 attempts
- Sync picks up new, changed and pinned chats, and retries downloads that failed
- Online/offline depends on whether your server answers, not only on the network
- Works with the cookie sessions of Open WebUI 0.14
- Servers with an `http://` address work on Android
- Background sync and sending work on Android, which stopped them halfway while the app wasn't visible
- Closing the app right after opening it no longer signs you out of Open WebUI 0.14 on Android
- The camera works in chats on Android, and asks for permission when it is first used

### Added
- Connect by typing just the server's address; the last server reopens on launch
- Saved chats are shown when the server can't be reached
- Outbox screen; search in message text; downloads are saved to the Downloads folder, with a message to open or share the file and a silent notification to find it later. This includes links to uploaded files, which used to replace the chat (on Android 9 and older, and on iOS, they open the share sheet)
- Share text and links from other apps, and on Android also images, videos and other files (up to 100 MB each). You choose the chat, with a search through all chats on the server
- Queued messages are sent and chats refreshed while the app is closed, with notifications. On Open WebUI 0.14 and later you allow this once
- Checks on every pull request, including against real Open WebUI servers

### Changed
- Saving chats is several times faster: they are downloaded in parallel. The setting "Requests per second" is now "Chats to download at once"
- Queued messages for different chats are sent at the same time
- The server's page stays open while you look at the server list
- Saving chats waits until the page has loaded; long saved chats open faster
- The Android app is much smaller. There is now one APK for recent phones and one for older 32-bit phones
- The app uses far less storage: chats are compressed and kept once, the search index is about 10 times smaller, and files from before a server update are deleted. Existing data is converted on the first launch
- The Service Worker in `webui-sw/` is no longer needed; pages load faster without it, and saved chats still open in the page while offline

### Security
- Tokens are kept in the system's secure storage, and only this server's token is captured
- Removing a server deletes its token, saved chats and queued messages

## [1.0.1-rc8] - 2025-12-19

### Added/Changed
- fix(release): make PR creation non-fatal due to permission restrictions (a1eefe9)