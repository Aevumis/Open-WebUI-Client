## MODIFIED Requirements

### Requirement: Add Server URL
The app SHALL accept a server address without a scheme and check that the server answers before opening it. It SHALL try `https` first, and `http` only for private-network hosts.

#### Scenario: Address without a scheme
- **WHEN** the user enters `chat.example.com` and the server answers
- **THEN** `https://chat.example.com` is saved and opened

#### Scenario: Nothing answers
- **WHEN** no candidate address answers
- **THEN** the user can cancel or add the server anyway

#### Scenario: Unencrypted connection
- **WHEN** only `http` answers on a private-network host
- **THEN** the user must confirm before the server is opened

### Requirement: Manage Server List
The app SHALL list the configured servers and let the user open, name and remove them. Removing a server SHALL delete its token, saved chats, queued messages and settings, unless another entry uses the same host.

#### Scenario: Removing a server with unsent messages
- **WHEN** the user removes a server that has queued messages
- **THEN** the confirmation says how many will be lost

### Requirement: Per-Server Sync Settings
The app SHALL offer, per server, the number of recent chats to save (1–500), chats to download at once (1–10), and whether to save chats automatically.

#### Scenario: Value out of range
- **WHEN** the user saves 9999 chats
- **THEN** 500 is stored
