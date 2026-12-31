## ADDED Requirements

### Requirement: Background Sync And Send
While the app is closed, it SHALL periodically send queued messages and refresh saved chats for each server it holds a token for. The system decides the timing, with a minimum interval of 15 minutes. Servers whose session exists only in the web page (Open WebUI 0.14 and later) SHALL be skipped.

#### Scenario: Server back while the app is closed
- **WHEN** the task runs, the server answers and a token is held
- **THEN** queued messages are sent in order and chats are refreshed

### Requirement: Local Notifications
After sending in the background, the app SHALL show a notification that is replaced when the reply is ready, and another when a message could not be sent. Notifications SHALL NOT contain chat text. Permission SHALL be requested once, when the first message is queued for a server that supports background sending.

#### Scenario: Tapping a reply notification
- **WHEN** the user taps it
- **THEN** that chat opens

#### Scenario: Tapping a failure notification
- **WHEN** the user taps it
- **THEN** the outbox opens
