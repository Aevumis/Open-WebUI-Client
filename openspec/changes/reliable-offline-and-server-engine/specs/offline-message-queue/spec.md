## ADDED Requirements

### Requirement: Complete Requests
A queued message SHALL be sent to the chat it was written in, after that chat's latest message, with the chat's model and history.

#### Scenario: Text queued offline
- **WHEN** the server becomes reachable
- **THEN** the message and its reply are saved in the original chat

### Requirement: No Duplicate Sends
A queued message SHALL NOT be sent twice, including when the response to a send is lost.

#### Scenario: Lost response
- **WHEN** the server accepts a message but the response never arrives
- **THEN** the next attempt finds the reply in the chat and removes the item without sending

### Requirement: Failed Messages Are Kept
The app SHALL NOT delete a queued message on its own. After 10 failed attempts, or a permanent refusal, it SHALL mark the message failed and tell the user.

#### Scenario: Deleted chat
- **WHEN** the chat no longer exists on the server
- **THEN** the message is marked failed with the reason and later messages in other chats are still sent

### Requirement: Outbox Screen
The app SHALL let the user view, edit, retry and delete queued messages, except while a message is being sent.

#### Scenario: Editing a failed message
- **WHEN** the user edits it and chooses to send
- **THEN** the new text is queued again

## MODIFIED Requirements

### Requirement: Auth Token Storage
Tokens SHALL be kept in the system's secure storage, available after the first unlock and only on this device. Tokens stored in AsyncStorage by older versions SHALL be moved there.

#### Scenario: Upgrade
- **WHEN** a token is read for the first time after the update
- **THEN** it is in secure storage and no longer in AsyncStorage

## REMOVED Requirements

### Requirement: Outbox Cleanup Bounds
**Reason**: It deleted messages people had written.
**Migration**: Failed messages are kept, see "Failed Messages Are Kept".
