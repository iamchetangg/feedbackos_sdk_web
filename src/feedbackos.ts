import {
  FeedbackOSClient,
  type ClientEvents,
  type ClientOptions,
  type IdentifyOptions,
  type SubmitFeedbackInput,
} from "./client";
import { FeedbackOSError } from "./core/errors";
import type { FeedbackType } from "./core/types";
import { FeedbackWidget, type PanelSize, type WidgetOptions, type WidgetTab } from "./widget/widget";

export interface InitOptions extends ClientOptions {
  /**
   * Drop-in widget options. Pass `false` to skip mounting the launcher; `FeedbackOS.open()`
   * still works and opens the form without a launcher.
   */
  widget?: WidgetOptions | false;
}

let client: FeedbackOSClient | null = null;
let widget: FeedbackWidget | null = null;
let widgetOptions: WidgetOptions | false | undefined;

const hasDom = () => typeof window !== "undefined" && typeof document !== "undefined";

function whenDomReady(fn: () => void) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn, { once: true });
  else fn();
}

function ensureWidget(): FeedbackWidget | null {
  if (!hasDom()) return null;
  if (!widget) {
    const c = requireClient();
    const opts = widgetOptions === false ? { launcher: false } : (widgetOptions ?? {});
    widget = new FeedbackWidget(c, opts);
    void widget.mount();
  }
  return widget;
}

function requireClient(): FeedbackOSClient {
  if (!client) {
    throw new FeedbackOSError("FeedbackOS.init() must be called first", { code: "not_initialized" });
  }
  return client;
}

/**
 * The FeedbackOS SDK. Call `FeedbackOS.init({ publishableKey })` once, then use the
 * other methods anywhere in your app.
 */
export const FeedbackOS = {
  /**
   * Initialises the SDK. Calling it again with the same key returns the existing
   * client; a different key throws until `reset()` is called.
   */
  init(options: InitOptions): FeedbackOSClient {
    if (client) {
      if (client.publishableKey === options.publishableKey?.trim()) return client;
      throw new FeedbackOSError("FeedbackOS is already initialised with a different key. Call reset() first.", {
        code: "already_initialized",
      });
    }
    const { widget: wOpts, ...clientOptions } = options;
    client = new FeedbackOSClient(clientOptions);
    widgetOptions = wOpts;
    client.start();
    client.getConfig().catch((err) => client?.log("config fetch failed", err));
    if (hasDom() && wOpts !== false) whenDomReady(() => client && ensureWidget());
    return client;
  },

  /** True once `init()` has run. */
  get isInitialized(): boolean {
    return client !== null;
  },

  /** The underlying client (throws before `init()`). */
  get client(): FeedbackOSClient {
    return requireClient();
  },

  /**
   * Tears the SDK down. With `{ clearData: true }` it also forgets this browser's
   * device id, identity and queued submissions.
   */
  reset(opts: { clearData?: boolean } = {}): void {
    if (!client) return;
    widget?.destroy();
    widget = null;
    widgetOptions = undefined;
    if (opts.clearData) client.clearLocalData();
    client.dispose();
    client = null;
  },

  /** Links this browser to your user id. Pass `{ userHash }` (from your server) for verified identity. */
  identify: (externalUserId: string, opts?: IdentifyOptions) => requireClient().identify(externalUserId, opts),
  clearIdentity: () => requireClient().clearIdentity(),
  deleteMe: () => requireClient().deleteMe(),
  getDeviceId: () => requireClient().getDeviceId(),
  getConfig: (opts?: { forceRefresh?: boolean }) => requireClient().getConfig(opts),
  ping: () => requireClient().ping(),

  submitFeedback: (input: SubmitFeedbackInput) => requireClient().submitFeedback(input),
  flushQueue: () => requireClient().flushQueue(),
  /** Number of submissions saved offline and waiting to be sent. */
  pendingCount: () => requireClient().pendingCount(),

  getBoard: (opts?: Parameters<FeedbackOSClient["getBoard"]>[0]) => requireClient().getBoard(opts),
  getRoadmap: () => requireClient().getRoadmap(),
  vote: (itemId: string) => requireClient().vote(itemId),
  unvote: (itemId: string) => requireClient().unvote(itemId),

  /** The hosted public board's shareable URL, or `null` when it isn't published. */
  getPublicBoardUrl: (opts?: { forceRefresh?: boolean }) => requireClient().getPublicBoardUrl(opts),
  /** A one-time board link signed in as the current user (5 minutes, single use). */
  createPublicBoardLink: () => requireClient().createPublicBoardLink(),
  /**
   * Opens the hosted public board (`<app>.feedbackos.dev`) in a new tab, signed in
   * as the current user. Call it from a click handler. Resolves `false` if the
   * browser blocked the tab.
   */
  openPublicBoard: () => requireClient().openPublicBoard(),

  getUnreadCount: () => requireClient().getUnreadCount(),
  /** Last known unread count (no network), or null before the first fetch. */
  get unreadCount(): number | null {
    return client?.unreadCount ?? null;
  },
  /** True while live notifications are connected. */
  get isLiveConnected(): boolean {
    return client?.isLiveConnected ?? false;
  },
  getMyItems: () => requireClient().getMyItems(),
  getThread: (itemId: string) => requireClient().getThread(itemId),
  sendReply: (itemId: string, body: string) => requireClient().sendReply(itemId, body),
  markThreadRead: (itemId: string) => requireClient().markThreadRead(itemId),

  // ── Headless controllers ─────────────────────────────────────────────────

  /** State container for "My requests" and a thread. Call `dispose()` when done. */
  createThreadsController: () => requireClient().createThreadsController(),
  /** State container for the board and roadmap. */
  createBoardController: (opts?: Parameters<FeedbackOSClient["createBoardController"]>[0]) =>
    requireClient().createBoardController(opts),

  // ── Drop-in screens ──────────────────────────────────────────────────────

  /** Opens the feedback form, optionally preselecting the type. */
  open(opts: { type?: FeedbackType } = {}): void {
    ensureWidget()?.open(opts);
  },

  /**
   * Opens the Board | Roadmap | My requests screen. Tabs the app has turned off
   * are hidden; an unavailable `tab` falls back to the first one.
   */
  openContainer(opts: { tab?: WidgetTab } = {}): void {
    ensureWidget()?.openHome(opts.tab);
  },

  /** Opens the public board. */
  openBoard(): void {
    ensureWidget()?.openHome("board");
  },

  /** Opens the roadmap. */
  openRoadmap(): void {
    ensureWidget()?.openHome("roadmap");
  },

  /** Opens this user's requests and their conversations. */
  openMyFeedback(): void {
    ensureWidget()?.openHome("requests");
  },

  /** Opens one request's conversation, e.g. from a `reply` event. */
  openThread(itemId: string): void {
    ensureWidget()?.openThread(itemId);
  },

  /** Closes the widget panel. */
  close(): void {
    widget?.close();
  },

  /**
   * Resizes the panel: `"fill"` covers the screen with a 12px margin on every edge,
   * `"default"` goes back to the corner popup. Applies now if open, otherwise on next open.
   */
  setSize(size: PanelSize): void {
    ensureWidget()?.setSize(size);
  },

  /** The panel's current size. */
  get size(): PanelSize {
    return widget?.panelSize ?? (widgetOptions || undefined)?.size ?? "default";
  },

  /** True while the widget panel is open. */
  get isOpen(): boolean {
    return widget?.opened ?? false;
  },

  /** Subscribes to SDK events. Returns an unsubscribe function. */
  on<K extends keyof ClientEvents>(event: K, listener: (payload: ClientEvents[K]) => void): () => void {
    return requireClient().events.on(event, listener);
  },
};
