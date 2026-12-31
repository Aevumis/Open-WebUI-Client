# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project adheres to Semantic Versioning.

## [Unreleased]
- Initial setup of release workflow and documentation.

## [1.0.1-rc8] - 2025-12-19

### Added/Changed
- fix(release): make PR creation non-fatal due to permission restrictions (a1eefe9)
## [1.0.1-rc9] - 2026-12-31

### Added/Changed
- ci: publish versions with a suffix as pre-releases (cb4a29c)
- ci: build with Node 24, which the current EAS CLI needs (6cb71ba)
- feat: sync and send in the background on Open WebUI 0.14 and later (284f20d)
- feat: add background sync, notifications and share-to-chat (d8559ea)
- feat: make offline messaging and sync reliable, and rework the app around a server engine (7ec298c)
- fix(deps): align dependencies to Expo SDK 54 to fix Android build (0818308)
- fix: resolve mutex deadlock, sync loop, and cache/security defects (c381c1b)
- docs: Archive outdated documentation files by moving them to a dedicated archive directory. (6727f4d)
- ``` feat(sync): add crawler-only sync mode and improve security for http:// connections (98c796a)
- ``` fix(offline): add manual sync buttons and fix WebView injection errors (bf9ff09)
- chore(release): 1.0.1-rc8 version + changelog (a5802ab)