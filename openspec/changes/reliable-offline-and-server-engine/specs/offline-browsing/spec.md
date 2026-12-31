## ADDED Requirements

### Requirement: Saved Chats When Unreachable
When a server's page can't be loaded, the app SHALL show that server's saved chats and load the page again by itself when the server returns.

#### Scenario: Server down at launch
- **WHEN** the last server doesn't answer
- **THEN** its saved chats are listed with a way to try again
