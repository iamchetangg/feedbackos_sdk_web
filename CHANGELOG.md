# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-25

### Added
- First release of the FeedbackOS web SDK.
- `FeedbackOS` singleton with `init`, `reset`, `identify`, `clearIdentity`, `deleteMe`, `getConfig` and `ping`.
- `submitFeedback` for bug reports and feature requests, with screenshot upload. Images are compressed to JPEG of about 256 KB before upload.
- Offline queue in `localStorage`:
  - Retries use exponential backoff with jitter, and wait for `Retry-After` on 429.
  - On 401/402 the queue pauses for 5 minutes.
  - Uploads are redone when their reservation has expired.
  - The queue retries when the browser comes back online, when the tab regains focus, and every minute.
- Board, roadmap, vote, and my-requests/threads methods.
- Live notifications over a WebSocket (`/v1/sdk/me/stream`), when the app config enables them. They come with `reply`, `statusChanged`, `unreadCount` and `connection` events, plus `unreadCount` and `isLiveConnected`.
  - The socket connects only while the page is visible, and closes after 30 s hidden.
  - It pings every 45 s and recycles a stale connection.
  - Reconnects use equal-jitter backoff from 1 s to 5 min.
  - The unread count is re-fetched on every connect and after events.
  - Turn it off with `liveNotifications: false`.
- Typed errors (`FeedbackOSError` and subclasses) and events (`submitted`, `queued`, `failed`, `open`, `close`).
- Drop-in `<feedbackos-widget>`:
  - The form has bug/idea type cards, a title, details, a category picker and screenshots (pick, paste or drop).
  - Light, dark and auto themes, with an accent colour override.
  - Accessible dialog with keyboard support, and a bottom sheet on mobile.
- Script-tag build (`dist/feedbackos.iife.js`) that initialises from `data-*` attributes, plus ESM and CJS builds with type definitions.
