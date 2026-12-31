## ADDED Requirements

### Requirement: Message Search
The cache SHALL be searchable by title and message text.

#### Scenario: Word inside a message
- **WHEN** the user searches for a word that occurs only in a message
- **THEN** its chat is listed

## MODIFIED Requirements

### Requirement: On-Disk Layout
Chats SHALL be stored in the SQLite database `openwebui.db`. JSON files from older versions SHALL be imported once and then deleted.

#### Scenario: Unreadable file
- **WHEN** one old file can't be read
- **THEN** it is skipped and the others are imported

## REMOVED Requirements

### Requirement: Index Reconciliation
**Reason**: The index and data are in one database and can't disagree.
**Migration**: None.
