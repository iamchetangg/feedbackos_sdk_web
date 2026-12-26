import type { FeedbackOSClient } from "../client";
import type { FeedbackOSError } from "../core/errors";
import type { MyItem, Thread, ThreadReply } from "../core/types";
import { Store, toError, type LoadStatus } from "./store";

export const DEFAULT_THREAD_POLLING_MS = 4_000;

export interface ThreadsState {
  /** "My requests" list. */
  itemsStatus: LoadStatus;
  items: MyItem[];
  /** The open thread (set by `openThread`). */
  threadId: string | null;
  threadStatus: LoadStatus;
  thread: Thread | null;
  /** Threads with unread replies. Follows the client's `unreadCount` event. */
  unreadCount: number;
  isSendingReply: boolean;
  /** Last error from a load or send. Cleared by the next successful action or `clearError()`. */
  error: FeedbackOSError | null;
}

export interface WatchOptions {
  /** How often to re-fetch the thread while the live connection is down (default 4000 ms). */
  pollingIntervalMs?: number;
}

/**
 * Headless state for "My requests" and one conversation thread. The web
 * counterpart of the Flutter SDK's `ThreadsBloc`.
 *
 * ```ts
 * const threads = FeedbackOS.createThreadsController();
 * threads.subscribe((s) => render(s));
 * await threads.loadMyItems();
 * await threads.openThread(id);
 * threads.watch(id);              // live refresh, polling fallback
 * await threads.sendReply("Thanks!");
 * threads.dispose();
 * ```
 */
export class ThreadsController extends Store<ThreadsState> {
  private readonly off: Array<() => void> = [];
  private itemsLoaded = false;
  private watchedId: string | null = null;
  private pollingMs = DEFAULT_THREAD_POLLING_MS;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private refreshing: Promise<void> | null = null;

  constructor(private readonly client: FeedbackOSClient) {
    super({
      itemsStatus: "idle",
      items: [],
      threadId: null,
      threadStatus: "idle",
      thread: null,
      unreadCount: client.unreadCount ?? 0,
      isSendingReply: false,
      error: null,
    });

    const onLive = ({ itemId }: { itemId: string }) => {
      if (itemId === this.watchedId) {
        // The user is looking at this thread: refresh it and keep it read.
        void this.refreshThread().then(() => this.markRead(itemId));
      }
      if (this.itemsLoaded) void this.refreshMyItems();
    };
    this.off.push(
      client.events.on("reply", onLive),
      client.events.on("statusChanged", onLive),
      client.events.on("fixAvailable", onLive),
      client.events.on("unreadCount", ({ count }) => this.set({ unreadCount: count })),
      // A new request (sent now or from the offline queue) belongs in the list.
      client.events.on("submitted", () => {
        if (this.itemsLoaded) void this.refreshMyItems();
      }),
      client.events.on("connection", ({ connected }) => {
        this.syncPolling();
        // Events are not replayed: catch up on anything missed while offline.
        if (connected && this.watchedId) void this.refreshThread();
      }),
    );

    if (typeof document !== "undefined") {
      const onVisibility = () => {
        if (document.visibilityState === "visible" && this.watchedId) void this.refreshThread();
        this.syncPolling();
      };
      document.addEventListener("visibilitychange", onVisibility);
      this.off.push(() => document.removeEventListener("visibilitychange", onVisibility));
    }
  }

  // ── My requests ──────────────────────────────────────────────────────────

  /** Loads this user's requests and the unread count. */
  async loadMyItems(): Promise<void> {
    this.itemsLoaded = true;
    this.set({ itemsStatus: "loading", error: null });
    try {
      const [items] = await Promise.all([this.client.getMyItems(), this.client.refreshUnread()]);
      this.set({ itemsStatus: "ready", items });
    } catch (err) {
      this.set({ itemsStatus: "error", error: toError(err) });
    }
  }

  /** Re-fetches the list without a loading state. Errors are ignored. */
  async refreshMyItems(): Promise<void> {
    this.itemsLoaded = true;
    try {
      const items = await this.client.getMyItems();
      this.set({ itemsStatus: "ready", items });
    } catch (err) {
      this.client.log("threads: list refresh failed", err);
    }
  }

  // ── Thread ───────────────────────────────────────────────────────────────

  /** Loads a thread and marks it read. The list and unread count update immediately. */
  async openThread(itemId: string): Promise<void> {
    let wasUnread = false;
    const items = this.getState().items.map((i) => {
      if (i.id !== itemId || !i.has_unread) return i;
      wasUnread = true;
      return { ...i, has_unread: false };
    });
    const sameThread = this.getState().threadId === itemId;
    this.set({
      items,
      unreadCount: wasUnread ? Math.max(0, this.getState().unreadCount - 1) : this.getState().unreadCount,
      threadId: itemId,
      thread: sameThread ? this.getState().thread : null,
      threadStatus: "loading",
      error: null,
    });
    try {
      const thread = await this.client.getThread(itemId);
      if (this.getState().threadId !== itemId) return; // another thread was opened meanwhile
      this.set({ thread, threadStatus: "ready" });
    } catch (err) {
      if (this.getState().threadId === itemId) this.set({ threadStatus: "error", error: toError(err) });
      return;
    }
    await this.markRead(itemId);
  }

  /** Re-fetches the open thread. Silent by default (no loading state, errors ignored). */
  refreshThread(opts: { silent?: boolean } = {}): Promise<void> {
    const itemId = this.getState().threadId;
    if (!itemId) return Promise.resolve();
    const silent = opts.silent !== false;
    if (silent && this.refreshing) return this.refreshing;
    if (!silent) this.set({ threadStatus: "loading", error: null });
    const run = (async () => {
      try {
        const thread = await this.client.getThread(itemId);
        if (this.getState().threadId === itemId) this.set({ thread, threadStatus: "ready" });
      } catch (err) {
        if (!silent && this.getState().threadId === itemId) this.set({ threadStatus: "error", error: toError(err) });
        else this.client.log("threads: thread refresh failed", err);
      }
    })();
    if (silent) {
      this.refreshing = run;
      void run.finally(() => (this.refreshing = null));
    }
    return run;
  }

  /**
   * Sends a reply on the open thread. Resolves with the reply, or null when it
   * failed (see `error`) or another send is in flight.
   */
  async sendReply(body: string): Promise<ThreadReply | null> {
    const { threadId, isSendingReply } = this.getState();
    if (!threadId || isSendingReply) return null;
    this.set({ isSendingReply: true, error: null });
    try {
      const reply = await this.client.sendReply(threadId, body);
      const { thread } = this.getState();
      this.set({
        isSendingReply: false,
        thread: thread && thread.id === threadId ? { ...thread, replies: [...thread.replies, reply] } : thread,
      });
      void this.refreshThread(); // sync status and timestamps
      return reply;
    } catch (err) {
      this.set({ isSendingReply: false, error: toError(err) });
      return null;
    }
  }

  /** Marks a thread read on the server and resyncs the unread count. */
  async markRead(itemId: string): Promise<void> {
    let count: number | null;
    try {
      await this.client.markThreadRead(itemId); // also resyncs the count
      count = this.client.unreadCount;
    } catch (err) {
      this.client.log("threads: mark read failed", err);
      count = await this.client.refreshUnread(); // undo the optimistic decrement if needed
    }
    // Set it even when the client's value didn't change, since openThread() decremented ours.
    if (count !== null) this.set({ unreadCount: count });
  }

  /** Closes the open thread (stops watching it). */
  closeThread(): void {
    this.unwatch();
    this.set({ threadId: null, thread: null, threadStatus: "idle" });
  }

  clearError(): void {
    if (this.getState().error) this.set({ error: null });
  }

  // ── Live updates ─────────────────────────────────────────────────────────

  /**
   * Keeps a thread fresh while it is on screen: live events refresh it, and it
   * is polled only while the live connection is down and the tab is visible.
   */
  watch(itemId: string, opts: WatchOptions = {}): void {
    this.watchedId = itemId;
    this.pollingMs = Math.max(1_000, opts.pollingIntervalMs ?? DEFAULT_THREAD_POLLING_MS);
    this.syncPolling();
  }

  unwatch(): void {
    this.watchedId = null;
    this.syncPolling();
  }

  /** True while the watched thread is being polled. */
  get isPolling(): boolean {
    return this.pollTimer !== undefined;
  }

  private syncPolling(): void {
    clearInterval(this.pollTimer);
    this.pollTimer = undefined;
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    if (!this.watchedId || this.disposed || hidden || this.client.isLiveConnected) return;
    this.pollTimer = setInterval(() => void this.refreshThread(), this.pollingMs);
  }

  /** Stops polling and removes every listener. */
  dispose(): void {
    this.watchedId = null;
    clearInterval(this.pollTimer);
    this.pollTimer = undefined;
    for (const fn of this.off.splice(0)) fn();
    this.destroyStore();
  }
}
