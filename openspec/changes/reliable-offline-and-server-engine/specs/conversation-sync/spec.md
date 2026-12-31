## ADDED Requirements

### Requirement: Sync On Open And Reconnect
While a server is open, the app SHALL sync when the server becomes reachable, when a session becomes available, and every 5 minutes, unless automatic saving is off.

#### Scenario: Server returns
- **WHEN** the server answers again after an outage
- **THEN** new and changed chats are downloaded

### Requirement: Parallel Downloads
The app SHALL download several chats at once, up to the server's setting (4 by default), and SHALL wait for the server's page to load first, for at most 10 seconds. When the server says it is overloaded, the app SHALL wait and try that chat once more.

#### Scenario: Many new chats
- **WHEN** 30 chats are new and the setting is 4
- **THEN** 4 are downloaded at a time until all are saved

### Requirement: Honest Sync Result
The app SHALL report how many chats could not be downloaded and SHALL retry them.

#### Scenario: Partial failure
- **WHEN** one of ten chats fails to download
- **THEN** nine are saved, one is reported, and it is tried again within a minute

### Requirement: Session Fallback
When a captured token is rejected, the app SHALL discard it and try the signed-in page before asking the user to sign in.

#### Scenario: Expired token, valid page session
- **WHEN** the native request returns 401 and the page is signed in
- **THEN** the sync continues through the page

## MODIFIED Requirements

### Requirement: Incremental Sync
Sync SHALL treat Open WebUI timestamps as seconds, include pinned and foldered chats, and download only chats that are new or changed since they were saved.

#### Scenario: Chat changed on another device
- **WHEN** its `updated_at` is later than that of the saved copy
- **THEN** it is downloaded again

## REMOVED Requirements

### Requirement: Sync Version Flag
**Reason**: Each sync compares versions per chat, so a "done" flag has no purpose.
**Migration**: None.
