## 1. Release fixes
- [x] 1.1 Send complete requests, once, and keep failed messages
- [x] 1.2 Fix sync timestamps, pinned chats and failure reporting
- [x] 1.3 Base connectivity on the server's answer
- [x] 1.4 Secure token storage, server wipe, quiet release logs
- [x] 1.5 Pull request checks

## 2. Customer journey
- [x] 2.1 One-field connect and reopening the last server
- [x] 2.2 Saved chats when unreachable
- [x] 2.3 Outbox screen
- [x] 2.4 Offline new-chat message, downloads, permissions, search
- [x] 2.5 Accessibility labels and shared theme

## 3. Architecture
- [x] 3.1 Server engine and transports
- [x] 3.2 Typed page script and validated bridge
- [x] 3.3 SQLite with migration
- [x] 3.4 Contract tests

## 4. Background and sharing
- [x] 4.1 Background sync and sending
- [x] 4.2 Notifications
- [x] 4.3 Share to chat
- [x] 4.4 Background access on 0.14 through an app session

## 5. Performance and size
- [x] 5.1 Parallel downloads and sending
- [x] 5.2 Keep the page open behind the server list, and sync after it has loaded
- [x] 5.3 Remove unused native libraries, one APK per processor type, code shrinking

## 6. Before release
- [ ] 6.1 New native build, with a provisioning profile for the iOS share extension
- [ ] 6.2 Test on an iPhone and an Android phone, including an upgrade from rc8
- [ ] 6.3 Test single sign-on, camera and microphone, and downloads on both
- [ ] 6.4 Test allowing background access on 0.14, background sending, notification taps and sharing on both
