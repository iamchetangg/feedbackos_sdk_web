# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.0] - 2026-12-26

Requires a FeedbackOS API that accepts the `X-FeedbackOS-App-Version`, `X-FeedbackOS-App-Build` and `X-FeedbackOS-Platform` headers.

### Added
- **Voters hear when a request ships.** Requests the user voted for appear in My requests once they ship, with an unread badge. They are marked *You voted*, show the status history, and have no reply box. `MyItem.relation` is `"submitted"` or `"voted"`.
- **Fix ready / Available to you.** When your team says which version has a fix, the conversation shows whether this user has it yet: "Fix ready in 2.4.1" with an **Update** button, or "Available to you". On the web a fix is available as soon as it is deployed. Headless: `MyItem.fix` (`FixInfo {state, version, platform, store_url}`), `null` when no version was given.
- `fixAvailable` event (`{ itemId, version, createdAt }`): the version this user runs now has a fix they were waiting for. `statusChanged` events carry an optional `fix`.

### Changed
- `appVersion` and `build` are sent with every request, not only with reports, so the server knows which version the user is on.
- Unread requests that shipped are labelled "New update" instead of "New reply".

## [0.4.0] - 2026-12-11

### Added
- **Public board on the web.** `FeedbackOS.openPublicBoard()` opens the app's hosted board (`https://<app>.feedbackos.dev`) in a new tab, signed in as the current end user through a one-time link from `POST /v1/sdk/board-handoff` (5-minute expiry, single use). If the link can't be created, the plain board URL opens instead. The tab is opened before any network call so popup blockers allow it; resolves `false` when the browser blocks it anyway.
- `getPublicBoardUrl()` returns the shareable board URL, or `null` when the board isn't published. `createPublicBoardLink()` returns the signed `BoardHandoff` for apps that open URLs themselves.
- `SdkConfig.public_board` (`{ enabled, url }`). Treated as disabled when absent.

## [0.3.0] - 2026-11-30

Requires a FeedbackOS API with device sessions (`POST /v1/sdk/session`) and stream tickets (`POST /v1/sdk/me/stream-ticket`).

### Added
- `identify(id, { userHash })` for verified identity: an HMAC-SHA256 of the user id computed on your server with the app's identity secret. Refusals throw `IdentityVerificationError` (`invalid_user_hash`, `identity_verification_required`).
- `persistScreenshots` option (default `true`). With `false`, screenshots of unsent reports are kept in memory only.

### Security
- Device sessions: the SDK registers the browser once via `POST /v1/sdk/session`, keeps the device secret in storage, and sends a 30-minute `Authorization: Bearer` token instead of the bare device id. Tokens refresh automatically, a lost secret re-registers as a new device, and servers without sessions fall back to the device header.
- Logging out or switching users deletes the previous user's unsent reports (`failed` event, code `discarded_on_logout`); anonymous reports move to the user who identifies.
- `apiUrl` must be `https://` (plain `http://` only for localhost).
- Requests are sent with `credentials: "omit"`, `referrerPolicy: "no-referrer"` and `cache: "no-store"`.
- `origin_not_allowed` (site not in the app's allowed origins) is an `AuthenticationError`, so queued reports pause instead of retrying in a loop.
- Live notifications authenticate with a single-use, 60-second ticket from `POST /v1/sdk/me/stream-ticket`, fetched before every connection attempt. The publishable key and device id are no longer put in the WebSocket URL, where proxies and server logs could record them. Requires a FeedbackOS API with stream tickets.

### Fixed
- Live notifications now connect in browsers. Browsers can't send the key/device headers on a WebSocket, and the API never read the old `?key=&device=` query parameters, so the socket was refused and kept retrying.

## 0.2.0 - 2026-11-26

Not published on its own; these changes first shipped in 0.3.0.

### Added
- Drop-in screens, matching the Flutter SDK:
  - **Home** with Board | Roadmap | My requests tabs and a **New request** button. Board and Roadmap appear only when the app enables them. The tab bar hides when only My requests is left, and the screen opens on My requests when there are unread replies.
  - **Board**: Top/New sort, optimistic voting, "Load more", and a *Yours* tag.
  - **Roadmap**: Planned, In progress and Shipped sections.
  - **My requests**: the user's previous requests, newest activity first, with unread highlights and a tab badge.
  - **Conversation**: the request, a progress stepper, status changes and the chat with the team. It has a composer (Enter sends, Shift+Enter adds a line) and keeps the draft through live updates. The conversation refreshes live, or by polling every 4 s while the socket is down and the tab is visible (`widget.threadPollingMs`).
  - Back navigation that returns focus, an unread badge on the launcher, and a "View my requests" link after sending.
- `FeedbackOS.openContainer({ tab })`, `openBoard()`, `openRoadmap()`, `openMyFeedback()` and `openThread(itemId)`.
- Headless controllers:
  - `ThreadsController` (`FeedbackOS.createThreadsController()`) and `BoardController` (`FeedbackOS.createBoardController()`), the web counterparts of `ThreadsBloc` and `BoardBloc`.
  - Both have `getState()` / `subscribe()`, so they work with React's `useSyncExternalStore`, Vue, Svelte or plain DOM.
  - They handle optimistic unread and votes with rollback, live refresh, catch-up on reconnect, and polling fallback.
- `FeedbackOS.pendingCount()`.
- Events: `threadOpened`; `open` now includes `view` and `tab`.
- Widget option `launcherOpens` and script attribute `data-launcher-opens`.
- Panel size. An expand/shrink button in the panel header makes the panel fill the screen, 12px in from every edge (or the safe area, if larger). There is also the widget option `size: "default" | "fill"`, `FeedbackOS.setSize()` and `FeedbackOS.size`, and the script attribute `data-size`. Hide the button with `expandable: false` or `data-expandable="false"`.
- When the panel fills a screen at least 760px wide, My requests shows the list as a sidebar with the selected conversation beside it. It opens on the newest one, and `openThread()` selects that conversation. Shrinking keeps a conversation the user opened, stacked on the list as before. The one shown by default closes, back to the plain list.

### Changed
- The launcher now opens the home screen instead of the form. Pass `widget: { launcherOpens: "form" }` (or `data-launcher-opens="form"`) for the old behaviour. `FeedbackOS.open()` still opens the form.
- `markThreadRead()` now resolves after the unread count has been re-fetched.
- The widget uses the FeedbackOS dashboard palette: green accent (`#008b5b` light, `#3ecf8e` dark), neutral grays and the dashboard's status colours. It also prefers Inter when the page already loads it.
- `widget.primaryColor` (and `data-primary-color`) now drives the whole accent. The widget derives the text colour on the fill, the tint and a readable accent-text shade for light and dark mode. Before, it only swapped the fill. `derivePrimaryPalette()` is exported for custom UIs. An unreadable colour logs a warning and keeps the default.

### Fixed
- `FeedbackOS.open()` (and the other `open*()` methods) called before `<body>` exists, for example from a `<head>` script, now shows the panel once the page is ready. Before, it was never added to the page.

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

[Unreleased]: https://github.com/iamchetangg/feedbackos_sdk_web/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/iamchetangg/feedbackos_sdk_web/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/iamchetangg/feedbackos_sdk_web/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/iamchetangg/feedbackos_sdk_web/compare/v0.1.0...v0.3.0
[0.1.0]: https://github.com/iamchetangg/feedbackos_sdk_web/releases/tag/v0.1.0
