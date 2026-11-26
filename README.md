<h1 align="center">FeedbackOS for the Web</h1>

<p align="center">
  Collect bug reports and feature requests from your website or web app,<br/>
  with a drop-in widget or your own UI.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/feedbackos-web"><img src="https://img.shields.io/npm/v/feedbackos-web.svg" alt="npm version"/></a>
  <img src="https://img.shields.io/badge/platform-web-blue" alt="platform"/>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT license"/></a>
</p>

---

## Features

| | |
|---|---|
| 📝 **Drop-in widget** | A floating button and feedback form for bug reports and feature requests, with screenshots (pick, paste or drop). Styles are isolated in a Shadow DOM. |
| ⚡ **Headless API** | Submit feedback from your own UI with a typed client. |
| 📦 **Offline-first** | Submissions are saved in the browser and sent automatically when the network is back. |
| 👤 **User identity** | Link feedback to your signed-in users, or keep it anonymous. |
| 🗳 **Board & roadmap data** | Read the public board and roadmap and let users vote. |
| 💬 **Threads** | Read your team's replies, answer them, and show unread counts. |
| 🔔 **Live notifications** | Replies and status changes arrive in real time over a WebSocket. |
| 🪶 **Small** | No dependencies. The script-tag build is about 15 KB gzipped. |

## Contents

1. [Installation](#installation)
2. [Initialize](#initialize)
3. [Widget](#widget)
4. [Headless submission](#headless-submission)
5. [Identify users](#identify-users)
6. [Board, roadmap & threads](#board-roadmap--threads)
7. [Live notifications](#live-notifications)
8. [Events](#events)
9. [Options](#options)
10. [Error handling](#error-handling)
11. [Good to know](#good-to-know)

## Installation

**npm**

```sh
npm install feedbackos-web
```

**Script tag** (no build step)

```html
<script
  src="https://unpkg.com/feedbackos-web@0.1.0/dist/feedbackos.iife.js"
  data-key="fos_pk_your_key"
  defer
></script>
```

The script tag initialises the SDK and shows the feedback button. Get your publishable key from your app's **Install** tab in the FeedbackOS dashboard.

## Initialize

Call `init` once, as early as possible:

```ts
import { FeedbackOS } from "feedbackos-web";

FeedbackOS.init({
  publishableKey: "fos_pk_your_key",
  appVersion: "2.3.0", // optional, shown with each report
});
```

Calling `init` again with the same key does nothing, so it is safe in React strict mode and on hot reload. Calling it with a different key throws until you call `FeedbackOS.reset()`.

On the server (SSR), `init` skips the widget, so you can call it from shared code. It is still best to call it in a client-only effect.

```tsx
// React / Next.js
useEffect(() => {
  FeedbackOS.init({ publishableKey: process.env.NEXT_PUBLIC_FEEDBACKOS_KEY! });
}, []);
```

## Widget

By default `init` adds a **Feedback** button in the bottom-right corner. Customise it, or hide it and open the form from your own button:

```ts
FeedbackOS.init({
  publishableKey: "fos_pk_your_key",
  widget: {
    position: "bottom-left",   // or "bottom-right"
    launcherLabel: "Send feedback",
    theme: "auto",             // "light" | "dark" | "auto"
    primaryColor: "#0ea5e9",
    showCategory: true,        // show the category picker when the app has categories
  },
});

// Or no floating button at all:
FeedbackOS.init({ publishableKey: "fos_pk_your_key", widget: { launcher: false } });

document.querySelector("#report-bug")!.addEventListener("click", () => {
  FeedbackOS.open({ type: "bug" }); // or "feature"
});
```

`FeedbackOS.close()` closes the form and `FeedbackOS.isOpen` tells you if it is open. Pass `widget: false` if you never want the widget mounted at startup. `FeedbackOS.open()` will still mount it on demand.

With the script tag, use data attributes:

| Attribute | Example |
|---|---|
| `data-key` | `fos_pk_…` (required) |
| `data-launcher` | `"false"` to hide the button |
| `data-position` | `"bottom-left"` |
| `data-theme` | `"light"`, `"dark"`, `"auto"` |
| `data-primary-color` | `"#0ea5e9"` |
| `data-label` | `"Send feedback"` |
| `data-app-version` | `"2.3.0"` |
| `data-api-url` | Custom API origin |
| `data-widget` | `"false"` to skip mounting at startup |
| `data-debug` | `"true"` |

`window.FeedbackOS` is available after the script runs. A `feedbackos:ready` event fires on `window` at the same time.

The widget hides itself when the app is disabled in the dashboard.

## Headless submission

Build your own form and send the result:

```ts
const result = await FeedbackOS.submitFeedback({
  type: "bug",                  // or "feature"
  title: "Checkout button does nothing",
  description: "Clicked it three times on Safari.",
  category: "Billing",          // optional, one of config.categories
  screenshots: [file],          // optional File/Blob[], up to config.limits.max_screenshots
});

if (result.status === "sent") {
  console.log("Created", result.itemId);
} else {
  // "queued": saved offline, sent automatically later
}
```

Large images are converted to JPEG of about 256 KB before upload. The browser's OS, browser version and language are attached automatically, with `platform: "web"`.

`FeedbackOS.getConfig()` returns the app's categories and limits.

## Identify users

```ts
// After login. Safe to call on every page load: it only hits the network when the id changes.
await FeedbackOS.identify(user.id);

// On logout
await FeedbackOS.clearIdentity();
```

Without `identify`, feedback is linked to an anonymous id kept in `localStorage`. To erase a user's data on the server (for example for a GDPR request), call `FeedbackOS.deleteMe()`.

## Board, roadmap & threads

There is no built-in UI for these yet. Use the data to build your own:

```ts
const { data, next_cursor } = await FeedbackOS.getBoard({ sort: "top" }); // or "new"
await FeedbackOS.vote(itemId);
await FeedbackOS.unvote(itemId);
const { planned, in_progress, shipped } = await FeedbackOS.getRoadmap();

const unread = await FeedbackOS.getUnreadCount();
const mine = await FeedbackOS.getMyItems();
const thread = await FeedbackOS.getThread(itemId);   // replies and status changes
await FeedbackOS.sendReply(itemId, "Thanks, that fixed it!");
await FeedbackOS.markThreadRead(itemId);
```

## Live notifications

When live notifications are enabled for your app in FeedbackOS, the SDK keeps a WebSocket open while the page is visible. Your team's replies and status changes then arrive in real time:

```ts
FeedbackOS.on("reply", ({ itemId, authorName, preview }) => {
  showToast(`${authorName ?? "The team"} replied: ${preview}`, () => openThread(itemId));
});

FeedbackOS.on("statusChanged", ({ itemId, toStatus }) => {
  console.log(itemId, "is now", toStatus); // "planned" | "in_progress" | "shipped" | …
});

// Keep a badge up to date. Fired on connect, after events, and after markThreadRead().
FeedbackOS.on("unreadCount", ({ count }) => setBadge(count));

FeedbackOS.unreadCount;     // last known count (no network), or null
FeedbackOS.isLiveConnected; // true while the socket is open
FeedbackOS.on("connection", ({ connected }) => {});
```

Good to know:
- **When it connects:** only while the tab is visible. It closes 30 s after the tab is hidden and reconnects when the tab is shown again or the network comes back.
- **Keepalive and reconnects:** it pings every 45 s and recycles a connection that stops answering. Reconnects back off from 1 s up to 5 min, with jitter.
- **Missed events:** events sent while disconnected aren't replayed. The SDK re-fetches the unread count on every reconnect, so badges stay right.
- **Turning it off:** pass `liveNotifications: false` to `init`.

## Events

```ts
const off = FeedbackOS.on("submitted", ({ item }) => console.log("sent", item.id));
FeedbackOS.on("queued", ({ clientSubmissionId }) => console.log("saved offline"));
FeedbackOS.on("failed", ({ error }) => console.warn("queued report rejected", error));
FeedbackOS.on("open", () => {});
FeedbackOS.on("close", () => {});
// Live notifications: "reply", "statusChanged", "unreadCount", "connection"
off(); // unsubscribe
```

`submitted` also fires when a queued submission is delivered later.

## Options

| Option | Default | |
|---|---|---|
| `publishableKey` | required | `fos_pk_…` |
| `appVersion` | `"web"` | Your app version, shown with each report |
| `build` | none | Build number or commit |
| `apiUrl` | `https://api.feedbackos.dev` | API origin |
| `timeoutMs` | `15000` | Request timeout |
| `liveNotifications` | `true` | Real-time replies and status changes, if enabled for the app |
| `autoFlush` | `true` | Retry queued submissions when back online, on tab focus, and every minute |
| `debug` | `false` | Log to the console |
| `widget` | `{}` | Widget options (see [Widget](#widget)), or `false` |
| `storage` | `localStorage` | Custom `{ get, set, remove }` storage |
| `fetch` | `globalThis.fetch` | Custom fetch |

## Error handling

Methods throw subclasses of `FeedbackOSError` with a `code` and, for HTTP errors, a `status`:

| Error | When |
|---|---|
| `ValidationError` | Bad input (e.g. a title shorter than 3 characters) |
| `AuthenticationError` | The key is invalid or revoked |
| `SubscriptionError` | The workspace needs an active plan |
| `RateLimitError` | Too many requests. `retryAfter` is in seconds |
| `PayloadTooLargeError`, `StorageError` | A screenshot is too large, or storage is full |
| `NetworkError` | Offline, timeout or blocked request |
| `ServerError` | 5xx |

```ts
import { FeedbackOSError, ValidationError } from "feedbackos-web";

try {
  await FeedbackOS.submitFeedback({ type: "bug", title: "x" });
} catch (e) {
  if (e instanceof ValidationError) showFieldError(e.message);
}
```

`submitFeedback` does not throw for network or server errors. It saves the report and returns `status: "queued"`.

## Good to know

- **Offline queue.** Up to 20 reports, kept for 7 days, stored in `localStorage` per key. A queued report is only sent while the same user (or the same anonymous visitor) is active.
- **Content Security Policy.** Allow `connect-src https://api.feedbackos.dev wss://api.feedbackos.dev https://*.r2.cloudflarestorage.com` (screenshots upload straight to storage). The widget injects a `<style>` into its Shadow DOM, so strict `style-src` policies need `'unsafe-inline'`.

## License

MIT, see [LICENSE](LICENSE).
