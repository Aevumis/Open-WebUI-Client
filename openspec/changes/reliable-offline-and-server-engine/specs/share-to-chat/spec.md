## ADDED Requirements

### Requirement: Share Text To A New Chat
The app SHALL accept text and links from other apps and put them in the composer of a new chat on the last used server, without sending them. An existing draft SHALL be kept.

#### Scenario: Server unreachable
- **WHEN** text is shared while the server can't be reached
- **THEN** it is kept while the app runs and added once the page has loaded and is signed in

#### Scenario: No server yet
- **WHEN** no server is configured
- **THEN** the user is asked to connect first and the text is added afterwards
