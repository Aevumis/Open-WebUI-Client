## ADDED Requirements

### Requirement: Share To A Chosen Chat
The app SHALL accept text and links shared from other apps, and on Android also images, videos and other files. It SHALL ask which chat they are for, and put them in that chat's composer without sending them. An existing draft SHALL be kept.

#### Scenario: Choosing a chat
- **WHEN** something is shared to the app
- **THEN** the user sees a preview, a choice for a new chat, and the chats of the server, newest first
- **AND** a search also finds chats that are only on the server, while it can be reached

#### Scenario: Server unreachable
- **WHEN** a chat is chosen while the server can't be reached
- **THEN** what was shared is added once the chat can be opened

#### Scenario: No server yet
- **WHEN** no server is configured
- **THEN** the user is asked to connect first and chooses a chat afterwards

#### Scenario: Chat no longer exists
- **WHEN** the chosen chat was deleted on the server
- **THEN** the user is asked to choose another one, and nothing is added to a different chat

#### Scenario: Cancelled
- **WHEN** the user leaves the screen without choosing
- **THEN** the app's copies of the shared files are deleted
