## ADDED Requirements

### Requirement: Validated Bridge
The app SHALL ignore messages from the page that lack the WebView's random value or don't match a known shape.

#### Scenario: Message from an embedded frame
- **WHEN** a frame posts a message without that value
- **THEN** it is ignored

### Requirement: New Chats Offline
When the user sends the first message of a new chat while offline, the app SHALL explain that this needs a connection and keep the text.

#### Scenario: New chat
- **WHEN** the user presses send on a new chat while offline
- **THEN** the composer still holds the text

### Requirement: Page Session State
The page script SHALL report when the page is signed in or shows the sign-in page.

#### Scenario: Signing out
- **WHEN** the site moves to `/auth`
- **THEN** the app stops making requests through the page

## MODIFIED Requirements

### Requirement: Auth Token Capture
The page script SHALL capture bearer tokens only from requests to the configured server's host.

#### Scenario: Direct connection to another provider
- **WHEN** the page sends another provider's API key
- **THEN** it is not captured

### Requirement: Same-Host Navigation Only
Top-level navigation to other hosts SHALL open in the system browser, except while signing in, that is, when the server redirects away before one of its own pages has loaded. Embedded frames SHALL load normally.

#### Scenario: Single sign-on
- **WHEN** the user signs in through an identity provider
- **THEN** the provider's pages open in the WebView and return to the server

### Requirement: File Download Handling
Files made by the page SHALL be saved to the Downloads folder on Android 10 and later, and offered through the share sheet elsewhere.

#### Scenario: Export on Android
- **WHEN** the user exports a chat
- **THEN** the file is saved to Downloads without asking where, or the share sheet opens with it on Android 9 and older
- **AND** a message at the top offers to open or share it for about 6 seconds
- **AND** a silent notification that opens the file stays until it is tapped or cleared, if notifications are allowed

#### Scenario: Link to an uploaded file
- **WHEN** the user opens a link to a file on the server
- **THEN** the file is saved like any other download, and the chat stays open

#### Scenario: Slow download
- **WHEN** fetching a file to save takes longer than a second
- **THEN** the app shows that it is downloading until the file is saved or has failed

## REMOVED Requirements

### Requirement: Web-Assisted Drain Fallback
**Reason**: It typed queued text into whichever chat was open.
**Migration**: The outbox sends through the page transport.

### Requirement: Web-Assisted Sync Fallback
**Reason**: Replaced by the page transport, which native sync code uses directly.
**Migration**: None.

### Requirement: Restricted WebView Permission Grants
**Reason**: The property it described doesn't exist in react-native-webview.
**Migration**: The system asks for camera and microphone when the page first uses them.
