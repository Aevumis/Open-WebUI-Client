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

### Added
- Connect by typing just the server's address; the last server reopens on launch
- Saved chats are shown when the server can't be reached
- Outbox screen; search in message text; Android downloads open the share sheet
- Share text and links from other apps to a new chat
- Queued messages are sent and chats refreshed while the app is closed, with notifications. On Open WebUI 0.14 and later you allow this once
- Checks on every pull request, including against real Open WebUI servers

### Security
- Tokens are kept in the system's secure storage, and only this server's token is captured
- Removing a server deletes its token, saved chats and queued messages

## [1.0.1-rc8] - 2025-12-19

### Added/Changed
- fix(release): make PR creation non-fatal due to permission restrictions (a1eefe9)