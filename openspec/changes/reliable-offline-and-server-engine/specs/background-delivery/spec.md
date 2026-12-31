## ADDED Requirements

### Requirement: Background Sync And Send
While the app is closed, it SHALL periodically send queued messages and refresh saved chats for each server it can reach without the web page. The system decides the timing, with a minimum interval of 15 minutes.

#### Scenario: Server back while the app is closed
- **WHEN** the task runs, the server answers and background access is allowed
- **THEN** queued messages are sent in order and chats are refreshed

### Requirement: Background Access
On servers that offer sessions to apps (Open WebUI 0.14 and later), the app SHALL offer once to work while it is closed. The user SHALL approve this on the server's own page; the app SHALL NOT approve it for them. It can be turned on and off in the server's settings.

#### Scenario: Allowing access
- **WHEN** the user accepts the offer and confirms on the server's page
- **THEN** the app holds its own session, in secure storage, and renews it without the page

#### Scenario: Lost renewal
- **WHEN** the response to a renewal is lost or the app is killed meanwhile
- **THEN** the same renewal is repeated and the session continues

#### Scenario: Ending access
- **WHEN** the user turns it off, signs out in the page, or removes the server
- **THEN** the app forgets the session and ends it on the server if that can be reached

#### Scenario: Not offered
- **WHEN** an administrator has disabled sessions for apps
- **THEN** no offer is shown, and the app syncs and sends while it is open

### Requirement: Local Notifications
After sending in the background, the app SHALL show a notification that is replaced when the reply is ready, and another when a message could not be sent. Notifications SHALL NOT contain chat text. Permission SHALL be requested once, when the first message is queued for a server that supports background sending.

#### Scenario: Tapping a reply notification
- **WHEN** the user taps it
- **THEN** that chat opens

#### Scenario: Tapping a failure notification
- **WHEN** the user taps it
- **THEN** the outbox opens
