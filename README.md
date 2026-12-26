<h1 align="center">FeedbackOS for the Web</h1>

<p align="center">
  Collect bug reports and feature requests from your website or web app,<br/>
  with a drop-in widget or your own UI.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/feedbackos-web"><img src="https://img.shields.io/npm/v/feedbackos-web.svg" alt="npm version"/></a>
  <img src="https://img.shields.io/badge/platform-web-blue" alt="platform"/>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-BSD--3--Clause-green.svg" alt="BSD 3-Clause license"/></a>
</p>

---

## Features

| | |
|---|---|
| 📝 **Drop-in widget** | A floating button that opens Board, Roadmap and My requests, a feedback form with screenshots (pick, paste or drop), and a chat view for each request. Styles are isolated in a Shadow DOM. |
| ⚡ **Headless API** | Typed methods for everything, plus state controllers for threads and the board that work with any UI library. |
| 📦 **Offline-first** | Submissions are saved in the browser and sent automatically when the network is back. |
| 👤 **User identity** | Link feedback to your signed-in users, or keep it anonymous. |
| 🗳 **Board & roadmap** | Show the public board and roadmap and let users vote. |
| 🌐 **Public board** | Open your hosted board at `<app>.feedbackos.dev`, signed in as the current user. |
| 💬 **Conversations** | Users see their previous requests, chat with your team, and get unread badges. |
| 🔔 **Live notifications** | Replies and status changes arrive in real time over a WebSocket. |
| 🪶 **Small** | No dependencies. The script-tag build is about 25 KB gzipped. |

## Contents

1. [Installation](#installation)
2. [Initialize](#initialize)
3. [Widget](#widget)
4. [Drop-in screens](#drop-in-screens)
5. [Headless submission](#headless-submission)
6. [Identify users](#identify-users)
7. [Headless controllers](#headless-controllers)
8. [Board, roadmap & threads methods](#board-roadmap--threads-methods)
9. [Live notifications](#live-notifications)
10. [Events](#events)
11. [Options](#options)
12. [Error handling](#error-handling)
13. [Good to know](#good-to-know)

## Installation

**npm**

```sh
npm install feedbackos-web
```

**Script tag** (no build step)

```html
<script
  src="https://unpkg.com/feedbackos-web@0.5.0/dist/feedbackos.iife.js"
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

By default `init` adds a **Feedback** button in the bottom-right corner. It opens the [drop-in screens](#drop-in-screens) (Board, Roadmap, My requests) with a **New request** button, and shows a badge when your team has replied. Customise it, or hide it and open the form from your own button:

```ts
FeedbackOS.init({
  publishableKey: "fos_pk_your_key",
  widget: {
    position: "bottom-left",   // or "bottom-right"
    launcherLabel: "Send feedback",
    theme: "auto",             // "light" | "dark" | "auto"
    primaryColor: "#0ea5e9",   // your brand colour; the rest of the accent is derived from it
    showCategory: true,        // show the category picker when the app has categories
    launcherOpens: "home",     // or "form" to open the feedback form directly
    size: "default",           // or "fill" to cover the screen, 12px in from every edge
    expandable: true,          // expand/shrink button in the panel header
  },
});

// Or no floating button at all:
FeedbackOS.init({ publishableKey: "fos_pk_your_key", widget: { launcher: false } });

document.querySelector("#report-bug")!.addEventListener("click", () => {
  FeedbackOS.open({ type: "bug" }); // or "feature"
});
```

**Brand colour.** Set one colour with `primaryColor` (hex, `rgb()`, or any CSS colour name). The widget builds the rest of the accent from it, separately for light and dark mode:

| Derived | Used for | Rule |
|---|---|---|
| Fill | Buttons, launcher, your chat bubbles, badges | Your exact colour on light. On dark, lightened only if it would be hard to see (3:1) |
| Text on fill | Button labels, bubble text | White or near-black, whichever reads better |
| Tint | Selected tabs and votes, focus halos | The fill at 10% (light) / 14% (dark) |
| Accent text | Links, selected votes, "New reply", tags | The fill, darkened (light) or lightened (dark) until it reads at 4.5:1 on the tint |

Without `primaryColor` the widget uses the FeedbackOS green. To use the same colours in your own UI, call `derivePrimaryPalette("#0ea5e9")`, which returns `{ light, dark }`, each with `primary`, `onPrimary`, `primaryLight` and `primaryText`.

`FeedbackOS.close()` closes the panel and `FeedbackOS.isOpen` tells you if it is open. Pass `widget: false` if you never want the widget mounted at startup. `FeedbackOS.open()` and the other `open*()` methods will still mount it on demand, with or without the launcher. They work even if called from a `<head>` script before `<body>` exists: the panel shows once the page is ready.

**Panel size.** The panel opens as a popup in the launcher's corner. Users can expand it to fill the screen, 12px in from every edge (or the device's safe area, if that is larger), with the button in its header. Set `expandable: false` to remove that button. To change the size from code:

```ts
FeedbackOS.setSize("fill");    // now if open, otherwise the next time it opens
FeedbackOS.setSize("default"); // back to the corner popup
FeedbackOS.size;               // "default" | "fill"
```

The size stays the same when the panel is closed and opened again. When the panel fills a screen at least 760px wide, My requests shows the list on the left and the selected conversation on the right.

With the script tag, use data attributes:

| Attribute | Example |
|---|---|
| `data-key` | `fos_pk_…` (required) |
| `data-launcher` | `"false"` to hide the button |
| `data-position` | `"bottom-left"` |
| `data-theme` | `"light"`, `"dark"`, `"auto"` |
| `data-primary-color` | `"#0ea5e9"`: your brand colour. The rest of the accent is derived from it (see [Brand colour](#widget)) |
| `data-label` | `"Send feedback"` |
| `data-launcher-opens` | `"form"` to open the form instead of the home screen |
| `data-size` | `"fill"` to open filling the screen |
| `data-expandable` | `"false"` to hide the expand/shrink button |
| `data-app-version` | `"2.3.0"` |
| `data-api-url` | Custom API origin |
| `data-widget` | `"false"` to skip mounting at startup |
| `data-debug` | `"true"` |

`window.FeedbackOS` is available after the script runs. A `feedbackos:ready` event fires on `window` at the same time.

The widget hides itself when the app is disabled in the dashboard.

## Drop-in screens

The same screens as the Flutter SDK, ready to open from anywhere:

```ts
FeedbackOS.openContainer();                  // Board | Roadmap | My requests
FeedbackOS.openContainer({ tab: "roadmap" }); // "board" | "roadmap" | "requests"
FeedbackOS.openBoard();
FeedbackOS.openRoadmap();
FeedbackOS.openMyFeedback();                 // this user's requests
FeedbackOS.openThread(itemId);               // one conversation

// Typical: open the conversation when your team replies.
FeedbackOS.on("reply", ({ itemId }) => FeedbackOS.openThread(itemId));
```

- **Board**: public requests sorted by Top or New, with voting and "Load more". Requests the user sent are tagged *Yours*.
- **Roadmap**: Planned, In progress and Shipped.
- **My requests**: everything this user sent, plus requests they voted for that have shipped (tagged *You voted*, read-only), newest activity first. Requests with unread replies are highlighted, and the tab shows an unread badge.
- **Conversation**: the request, its progress (Open → Planned → In progress → Shipped), status changes and the chat with your team. Users reply from a composer at the bottom (Enter sends, Shift+Enter adds a line). When a request ships in a known version, it also says whether this user has it: "Fix ready in 2.4.1" or "Available to you". New replies show up live; if the live connection is down, the open conversation is re-checked every 4 s (`widget.threadPollingMs`) while the tab is visible.

Board and Roadmap appear only when they are turned on for the app in FeedbackOS. When neither is on, the screen shows My requests without a tab bar. When there are unread replies, it opens on My requests.

### Public board on the web

When you publish the board in the dashboard (**Settings → Public board**), anyone can vote at `https://<app>.feedbackos.dev`. To open it in a new tab, signed in as the current user so web votes count as the same person:

```ts
button.addEventListener("click", () => FeedbackOS.openPublicBoard());
```

Call it from a click handler: the tab opens before any network call, so popup blockers allow it. It uses a one-time link that expires after 5 minutes. If the link can't be created, the plain board URL opens instead. It resolves `false` if the browser blocked the tab, and rejects with code `feature_disabled` when the board isn't published.

For a share link with no identity (or `null` when the board isn't published):

```ts
const url = await FeedbackOS.getPublicBoardUrl();
```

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

`FeedbackOS.getConfig()` returns the app's categories and limits. `FeedbackOS.pendingCount()` returns how many reports are waiting in the offline queue.

## Identify users

```ts
// After login. Safe to call on every page load: it only hits the network when the id changes.
await FeedbackOS.identify(user.id);

// On logout. Reports this user wrote offline that weren't sent yet are deleted.
await FeedbackOS.clearIdentity();
```

Without `identify`, feedback is linked to an anonymous id kept in `localStorage`. To erase a user's data on the server (for example for a GDPR request), call `FeedbackOS.deleteMe()`.

### Verified identity

Anyone can call `identify()` with any id, so by default the dashboard shows ids as **Unverified**. To prove the id is really your logged-in user, create an identity secret in the dashboard (**App settings → Security**), compute an HMAC of the user id **on your server**, and pass it in:

```ts
// Server (Node). Never ship the secret to the browser.
const userHash = crypto.createHmac("sha256", process.env.FEEDBACKOS_IDENTITY_SECRET).update(user.id).digest("hex");

// Browser
await FeedbackOS.identify(user.id, { userHash });
```

With **Require verified identity** on, unsigned calls fail with `IdentityVerificationError` (`identity_verification_required`), and a wrong hash fails with `invalid_user_hash`.

### Device sessions

The SDK registers this browser once and keeps a device secret in `localStorage` next to the device id. Requests then carry a 30-minute session token (`Authorization: Bearer …`) instead of the bare device id, and tokens are refreshed automatically. Nothing to configure. On servers without sessions the SDK falls back to the device id header.

## Headless controllers

To build your own screens, use the same state containers the widget uses (the web counterparts of the Flutter SDK's `ThreadsBloc` and `BoardBloc`). They load data, update unread counts and votes optimistically, refresh from live events, and fall back to polling. They don't depend on any UI library.

```ts
const threads = FeedbackOS.createThreadsController();
const off = threads.subscribe((s) => render(s)); // called after every change
await threads.loadMyItems();                     // s.items, s.itemsStatus, s.unreadCount

await threads.openThread(itemId);                // s.thread, s.threadStatus; marks it read
threads.watch(itemId);                           // live refresh, polling fallback while offline
const reply = await threads.sendReply("Thanks!"); // null on failure, see s.error
threads.unwatch();

off();
threads.dispose();                               // when the screen goes away
```

```ts
const board = FeedbackOS.createBoardController({ pageSize: 25 });
board.subscribe((s) => render(s));     // s.items, s.boardStatus, s.hasMore, s.roadmap, s.voting, s.error
await board.load("top");               // or "new"
await board.loadMore();
await board.toggleVote(itemId);        // optimistic, rolled back on failure
await board.loadRoadmap();
```

`getState()` returns a new object after every change, so it works directly with React:

```tsx
import { useEffect, useMemo, useSyncExternalStore } from "react";

function MyRequests() {
  const threads = useMemo(() => FeedbackOS.createThreadsController(), []);
  useEffect(() => {
    void threads.loadMyItems();
    return () => threads.dispose();
  }, [threads]);
  const { items, itemsStatus } = useSyncExternalStore(threads.subscribe, threads.getState);
  if (itemsStatus === "loading" && !items.length) return <p>Loading…</p>;
  return <ul>{items.map((i) => <li key={i.id}>{i.title}{i.has_unread && " •"}</li>)}</ul>;
}
```

Statuses are `"idle" | "loading" | "ready" | "error"`. Errors are `FeedbackOSError`s in `state.error`, and controller methods don't throw.

## Board, roadmap & threads methods

Plain async methods, if you'd rather manage state yourself:

```ts
const { data, next_cursor } = await FeedbackOS.getBoard({ sort: "top" }); // or "new"
await FeedbackOS.vote(itemId);
await FeedbackOS.unvote(itemId);
const { planned, in_progress, shipped } = await FeedbackOS.getRoadmap();

const unread = await FeedbackOS.getUnreadCount();
const mine = await FeedbackOS.getMyItems();
const thread = await FeedbackOS.getThread(itemId);   // replies and status changes
// mine[0].relation: "submitted" | "voted" (voted requests are read-only)
// mine[0].fix: { state: "ready" | "available", version, platform, store_url } | null
await FeedbackOS.sendReply(itemId, "Thanks, that fixed it!");
await FeedbackOS.markThreadRead(itemId);
```

## Live notifications

When live notifications are enabled for your app in FeedbackOS, the SDK keeps a WebSocket open while the page is visible. Your team's replies and status changes then arrive in real time:

```ts
FeedbackOS.on("reply", ({ itemId, authorName, preview }) => {
  showToast(`${authorName ?? "The team"} replied: ${preview}`, () => openThread(itemId));
});

// Also fires when a request this user voted for ships.
FeedbackOS.on("statusChanged", ({ itemId, toStatus, fix }) => {
  console.log(itemId, "is now", toStatus); // "planned" | "in_progress" | "shipped" | …
  // fix?.state === "ready": it's in fix.version, which this user doesn't have yet.
});

// The version this user runs now has a fix they were waiting for.
FeedbackOS.on("fixAvailable", ({ itemId, version }) => {});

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
FeedbackOS.on("open", ({ view, tab }) => {}); // view: "form" | "home" | "thread"
FeedbackOS.on("close", () => {});
FeedbackOS.on("threadOpened", ({ itemId }) => {}); // the widget showed a conversation
// Live notifications: "reply", "statusChanged", "fixAvailable", "unreadCount", "connection"
off(); // unsubscribe
```

`submitted` also fires when a queued submission is delivered later.

## Options

| Option | Default | |
|---|---|---|
| `publishableKey` | required | `fos_pk_…` |
| `appVersion` | `"web"` | Your app version, shown with each report and sent with every request |
| `build` | none | Build number or commit |
| `apiUrl` | `https://api.feedbackos.dev` | API origin. Must be `https://` (plain `http://` only for localhost) |
| `timeoutMs` | `15000` | Request timeout |
| `liveNotifications` | `true` | Real-time replies and status changes, if enabled for the app |
| `autoFlush` | `true` | Retry queued submissions when back online, on tab focus, and every minute |
| `debug` | `false` | Log to the console |
| `widget` | `{}` | Widget options (see [Widget](#widget)), or `false` |
| `storage` | `localStorage` | Custom `{ get, set, remove }` storage |
| `persistScreenshots` | `true` | Keep screenshots of unsent reports in storage. With `false` they stay in memory, so a report sent after a reload has no screenshots |
| `fetch` | `globalThis.fetch` | Custom fetch |

## Error handling

Methods throw subclasses of `FeedbackOSError` with a `code` and, for HTTP errors, a `status`:

| Error | When |
|---|---|
| `ValidationError` | Bad input (e.g. a title shorter than 3 characters) |
| `AuthenticationError` | The key is invalid or revoked, or this website isn't in the app's allowed origins (`origin_not_allowed`) |
| `IdentityVerificationError` | `identify()` was refused: `invalid_user_hash` or `identity_verification_required` |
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

- **Offline queue.** Up to 20 reports, kept for 7 days, stored in `localStorage` per key. A queued report is only sent while the same user (or the same anonymous visitor) is active. Logging out (`clearIdentity()`) or switching users deletes the previous user's unsent reports (a `failed` event with code `discarded_on_logout`), so the next person on a shared computer can't read them.
- **Allowed origins.** An app can restrict its key to your websites (**App settings → Security**). Requests from other sites fail with `origin_not_allowed`.
- **Requests.** The SDK sends no cookies or referrer and bypasses the HTTP cache; per-user responses are `Cache-Control: no-store`.
- **Content Security Policy.** Allow `connect-src https://api.feedbackos.dev wss://api.feedbackos.dev https://*.r2.cloudflarestorage.com` (screenshots upload straight to storage). The widget injects a `<style>` into its Shadow DOM, so strict `style-src` policies need `'unsafe-inline'`.

## License

BSD 3-Clause, see [LICENSE](LICENSE).
