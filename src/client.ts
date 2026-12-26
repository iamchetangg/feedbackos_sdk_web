import { appVersionHeaders, collectDeviceInfo, PLATFORM } from "./core/device";
import { Emitter } from "./core/emitter";
import { FeedbackOSError, NotFoundError, ValidationError } from "./core/errors";
import { HttpClient } from "./core/http";
import { IdentityStore, uuidv4 } from "./core/identity";
import { SubmissionQueue } from "./core/queue";
import { SessionManager } from "./core/session";
import {
  RealtimeClient,
  streamUrl,
  type FixAvailableEvent,
  type ReplyReceivedEvent,
  type StatusChangedEvent,
  type WebSocketFactory,
} from "./core/realtime";
import { BrowserStore, type KeyValueStore } from "./core/storage";
import { BoardController, type BoardControllerOptions } from "./controllers/board";
import { ThreadsController } from "./controllers/threads";
import type {
  BoardHandoff,
  BoardPage,
  FeedbackType,
  PingResponse,
  Roadmap,
  SdkConfig,
  StreamTicket,
  SubmitFeedbackBody,
  SubmittedItem,
  Thread,
  ThreadReply,
  MyItem,
  VoteResult,
} from "./core/types";
import {
  blobToDataUrl,
  compressImage,
  dataUrlToBlob,
  DEFAULT_MAX_BYTES,
  DEFAULT_TYPES,
  uploadScreenshot,
  type Compressor,
  type UploadLimits,
} from "./core/uploads";

export const SDK_VERSION: string = typeof __SDK_VERSION__ === "string" ? __SDK_VERSION__ : "0.0.0";
export const KEY_PATTERN = /^fos_pk_[0-9a-z]{8,64}$/;
const IDENTIFIED_KEY = "fos_identified_v1";
const FLUSH_INTERVAL_MS = 60_000;
const DEFAULT_MAX_SCREENSHOTS = 3;

export interface ClientOptions {
  /** Publishable key from the FeedbackOS dashboard (`fos_pk_…`). */
  publishableKey: string;
  /** API origin. Defaults to `https://api.feedbackos.dev`. */
  apiUrl?: string;
  /** Your app's version, shown with each report and sent with every request. Defaults to `"web"`. */
  appVersion?: string;
  /** Your app's build number or commit. */
  build?: string;
  /** Request timeout in ms (default 15000). */
  timeoutMs?: number;
  /** Log SDK activity to the console. */
  debug?: boolean;
  /** Retry queued submissions on reconnect, tab focus and every minute (default true). */
  autoFlush?: boolean;
  /** Advanced: custom storage (defaults to localStorage with a memory fallback). */
  storage?: KeyValueStore;
  /** Advanced: custom fetch implementation. */
  fetch?: typeof fetch;
  /** Advanced: custom image compressor. */
  compressImage?: Compressor;
  /**
   * Live replies and status changes over a WebSocket (default true). Only connects
   * when the app has live notifications enabled in FeedbackOS.
   */
  liveNotifications?: boolean;
  /** Advanced: custom WebSocket factory. */
  createWebSocket?: WebSocketFactory;
  /**
   * Keep screenshots of reports that couldn't be sent yet in localStorage until they are
   * delivered (default true). With false they stay in memory only: if the page reloads
   * first, the report is sent without its screenshots.
   */
  persistScreenshots?: boolean;
}

export interface IdentifyOptions {
  /**
   * Hex HMAC-SHA256 of the user id, keyed with your app's identity secret and computed on
   * your server. Marks the user as verified; required when the app enforces verified identity.
   */
  userHash?: string;
}

export interface SubmitFeedbackInput {
  type: FeedbackType;
  title: string;
  description?: string;
  category?: string;
  /** Up to `config.limits.max_screenshots` images (JPEG/PNG; others are converted). */
  screenshots?: Blob[];
}

export type SubmitFeedbackResult =
  | { status: "sent"; clientSubmissionId: string; itemId: string; item: SubmittedItem }
  | { status: "queued"; clientSubmissionId: string; reason: FeedbackOSError };

export interface ClientEvents extends Record<string, unknown> {
  /** A submission reached the server (immediately or from the offline queue). */
  submitted: { clientSubmissionId: string; item: SubmittedItem };
  /** A submission was saved offline and will be retried. */
  queued: { clientSubmissionId: string; error: FeedbackOSError };
  /** A queued submission was rejected by the server and dropped. */
  failed: { clientSubmissionId: string; error: FeedbackOSError };
  /** The widget panel opened. `view` is the first screen shown. */
  open: { type?: FeedbackType; view: "form" | "home" | "thread"; tab?: "board" | "roadmap" | "requests" };
  close: Record<string, never>;
  /** The widget showed a conversation thread. */
  threadOpened: { itemId: string };
  /** Live: your team replied to one of this user's requests. */
  reply: ReplyReceivedEvent;
  /** Live: the status of one of this user's requests changed, or a request they voted for shipped. */
  statusChanged: StatusChangedEvent;
  /** Live: the version of your app this user runs now has a fix they were waiting for. */
  fixAvailable: FixAvailableEvent;
  /** The number of this user's threads with unread replies changed. */
  unreadCount: { count: number };
  /** The live connection opened or closed. */
  connection: { connected: boolean };
}

/**
 * Headless FeedbackOS client. Most apps use the `FeedbackOS` singleton instead,
 * which wraps one client and the widget.
 */
export class FeedbackOSClient {
  readonly publishableKey: string;
  readonly events = new Emitter<ClientEvents>();
  private readonly http: HttpClient;
  private readonly session: SessionManager;
  private readonly identity: IdentityStore;
  private readonly store: KeyValueStore;
  private readonly queue: SubmissionQueue;
  private readonly compress: Compressor;
  private readonly options: ClientOptions;
  private configPromise: Promise<SdkConfig> | null = null;
  private config: SdkConfig | null = null;
  private teardown: Array<() => void> = [];
  private realtime: RealtimeClient | null = null;
  private isDisposed = false;
  private unread: number | null = null;
  private unreadTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: ClientOptions) {
    const key = options.publishableKey?.trim();
    if (!key || !KEY_PATTERN.test(key)) {
      throw new ValidationError("FeedbackOS: publishableKey must look like fos_pk_…", { code: "invalid_key" });
    }
    this.options = options;
    this.publishableKey = key;
    this.store = options.storage ?? new BrowserStore();
    this.identity = new IdentityStore(this.store);
    this.compress = options.compressImage ?? compressImage;
    this.http = new HttpClient({
      publishableKey: key,
      apiUrl: options.apiUrl,
      timeoutMs: options.timeoutMs,
      getDeviceId: () => this.identity.getDeviceId(),
      appHeaders: appVersionHeaders({ appVersion: options.appVersion, build: options.build }),
      fetch: options.fetch,
    });
    this.session = new SessionManager({
      http: this.http,
      store: this.store,
      identity: this.identity,
      log: (...a) => this.log(...a),
      // A new device id: the server no longer knows the user, so identify() must run again.
      onDeviceReset: () => this.store.remove(IDENTIFIED_KEY),
    });
    this.http.setAuth(this.session);
    this.queue = new SubmissionQueue({
      store: this.store,
      scope: key,
      submit: (body) => this.http.post<SubmittedItem>("/feedback", body),
      uploadDataUrl: async (dataUrl) =>
        uploadScreenshot(this.http, dataUrlToBlob(dataUrl), await this.uploadLimits(), async (b) => b),
      currentUserId: () => this.identity.getExternalUserId(),
      persistScreenshots: options.persistScreenshots,
      onSent: (clientSubmissionId, item) => {
        this.log("submission sent", clientSubmissionId);
        this.events.emit("submitted", { clientSubmissionId, item });
      },
      onDropped: (clientSubmissionId, error) => {
        this.log("queued submission dropped", clientSubmissionId, error);
        this.events.emit("failed", { clientSubmissionId, error });
      },
    });
  }

  /** Starts background retries and live notifications. Called by `FeedbackOS.init`. */
  start(): void {
    this.flushQueue();
    void this.startRealtime();
    if (this.options.autoFlush === false || typeof window === "undefined") return;
    const flush = () => this.flushQueue();
    const onVisible = () => {
      if (document.visibilityState === "visible") flush();
    };
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(flush, FLUSH_INTERVAL_MS);
    this.teardown.push(
      () => window.removeEventListener("online", flush),
      () => document.removeEventListener("visibilitychange", onVisible),
      () => clearInterval(timer),
    );
  }

  /** Stops background work and removes listeners. */
  dispose(): void {
    this.isDisposed = true;
    for (const fn of this.teardown.splice(0)) fn();
    this.realtime?.stop();
    this.realtime = null;
    clearTimeout(this.unreadTimer);
    this.events.clear();
  }

  // ── Live notifications ──────────────────────────────────────────────────

  /** True while the live WebSocket is open. */
  get isLiveConnected(): boolean {
    return this.realtime?.connected ?? false;
  }

  /** Last known unread thread count, or null before it has been fetched. */
  get unreadCount(): number | null {
    return this.unread;
  }

  private async startRealtime(): Promise<void> {
    if (this.options.liveNotifications === false || this.realtime) return;
    const factory = this.options.createWebSocket ?? (typeof WebSocket === "function" ? undefined : null);
    if (factory === null) return; // no WebSocket (SSR / old runtime)
    let config: SdkConfig;
    try {
      config = await this.getConfig();
    } catch {
      return; // offline: the next init() or page load tries again
    }
    if (!config.realtime?.enabled || this.realtime || this.isDisposed) return;
    this.realtime = new RealtimeClient({
      // A fresh single-use ticket per attempt: browsers can't send the key/device headers on a
      // WebSocket, and those long-lived credentials must not end up in URLs (and server logs).
      url: async () => streamUrl(this.http.apiUrl, (await this.createStreamTicket()).ticket),
      createSocket: factory,
      log: (...a) => this.log(...a),
      onOpen: () => void this.refreshUnread(),
      onConnectionChange: (connected) => this.events.emit("connection", { connected }),
      onEvent: (e) => {
        if (e.type === "reply") {
          const { type: _t, ...payload } = e;
          this.events.emit("reply", payload);
        } else if (e.type === "statusChanged") {
          const { type: _t, ...payload } = e;
          this.events.emit("statusChanged", payload);
        } else {
          const { type: _t, ...payload } = e;
          this.events.emit("fixAvailable", payload);
        }
        this.scheduleUnreadRefresh();
      },
    });
    this.realtime.start();
  }

  private createStreamTicket(): Promise<StreamTicket> {
    return this.http.post<StreamTicket>("/me/stream-ticket");
  }

  /** Fetches the unread count and emits `unreadCount` if it changed. */
  async refreshUnread(): Promise<number | null> {
    try {
      return await this.getUnreadCount();
    } catch (err) {
      this.log("unread refresh failed", err);
      return this.unread;
    }
  }

  private setUnread(count: number): number {
    if (this.unread !== count) {
      this.unread = count;
      this.events.emit("unreadCount", { count });
    }
    return count;
  }

  // The server counts unread threads, so re-fetch instead of adding 1 per event.
  private scheduleUnreadRefresh(): void {
    clearTimeout(this.unreadTimer);
    this.unreadTimer = setTimeout(() => void this.refreshUnread(), 300);
  }

  // ── Identity ────────────────────────────────────────────────────────────

  /** Anonymous id for this browser, sent with every request. */
  getDeviceId(): string {
    return this.identity.getDeviceId();
  }

  /** The id passed to `identify()`, or null. Persists across reloads. */
  getUserId(): string | null {
    return this.identity.getExternalUserId();
  }

  /**
   * Links this browser to your own user id so their reports and replies follow them.
   * Safe to call on every page load: the request is only sent when the id changes.
   */
  async identify(externalUserId: string, opts: IdentifyOptions = {}): Promise<void> {
    const id = String(externalUserId ?? "").trim();
    if (!id || id.length > 255) {
      throw new ValidationError("externalUserId must be 1–255 characters", { code: "invalid_request" });
    }
    const userHash = opts.userHash?.trim().toLowerCase() || undefined;
    if (userHash !== undefined && !/^[0-9a-f]{64}$/.test(userHash)) {
      throw new ValidationError("userHash must be a 64-character hex HMAC-SHA256", { code: "invalid_request" });
    }
    // Remember the hash too, so adding one later (or a new one) is sent to the server.
    const marker = `${id}\u0000${userHash ?? ""}`;
    if (this.store.get(IDENTIFIED_KEY) === marker) {
      this.identity.setExternalUserId(id);
      return;
    }
    const previous = this.identity.getExternalUserId();
    await this.http.post("/identify", { external_user_id: id, ...(userHash ? { user_hash: userHash } : {}) });
    this.identity.setExternalUserId(id);
    this.store.set(IDENTIFIED_KEY, marker);
    if (previous === null) this.queue.reassignAnonymous(id);
    else if (previous !== id) this.discardQueuedFor(previous);
    this.flushQueue();
    this.realtime?.restart();
    void this.refreshUnread();
  }

  /** Unlinks the user (call on logout). Their reports that weren't sent yet are deleted. */
  async clearIdentity(): Promise<void> {
    const previous = this.identity.getExternalUserId();
    if (previous === null && this.store.get(IDENTIFIED_KEY) === null) return;
    await this.http.post("/identify", { external_user_id: null });
    this.identity.setExternalUserId(null);
    this.store.remove(IDENTIFIED_KEY);
    if (previous !== null) this.discardQueuedFor(previous);
    this.flushQueue();
    this.realtime?.restart();
    void this.refreshUnread();
  }

  /** On logout or a user switch: the next person on this device must not see these reports. */
  private discardQueuedFor(userId: string): void {
    for (const clientSubmissionId of this.queue.removeForUser(userId)) {
      this.events.emit("failed", {
        clientSubmissionId,
        error: new FeedbackOSError("Unsent report deleted because the user logged out", {
          code: "discarded_on_logout",
        }),
      });
    }
  }

  /** Erases this end user's data on the server and forgets the local identity. */
  async deleteMe(): Promise<void> {
    await this.http.delete("/me");
    this.queue.clear();
    this.session.reset();
    this.identity.clear();
    this.store.remove(IDENTIFIED_KEY);
    this.setUnread(0);
    this.realtime?.restart(); // reconnects with the new device id
  }

  // ── Config ──────────────────────────────────────────────────────────────

  /** Public app config (categories, limits, board/roadmap flags). Cached after the first call. */
  getConfig(opts: { forceRefresh?: boolean } = {}): Promise<SdkConfig> {
    if (opts.forceRefresh || !this.configPromise) {
      this.configPromise = this.http
        .get<SdkConfig>(`/config/${encodeURIComponent(this.publishableKey)}`, { anonymous: true })
        .then((c) => {
          this.config = { ...c, branding: c.branding ?? false };
          return this.config;
        })
        .catch((err) => {
          this.configPromise = null;
          throw err;
        });
    }
    return this.configPromise;
  }

  /** Last config fetched, if any (no network). */
  getCachedConfig(): SdkConfig | null {
    return this.config;
  }

  /** Checks the key and connectivity. */
  ping(): Promise<PingResponse> {
    return this.http.get<PingResponse>("/ping");
  }

  private async uploadLimits(): Promise<UploadLimits & { max_screenshots: number }> {
    const c = this.config ?? (await this.getConfig().catch(() => null));
    return {
      max_screenshots: c?.limits.max_screenshots ?? DEFAULT_MAX_SCREENSHOTS,
      max_screenshot_bytes: c?.limits.max_screenshot_bytes ?? DEFAULT_MAX_BYTES,
      screenshot_types: c?.limits.screenshot_types ?? DEFAULT_TYPES,
    };
  }

  // ── Feedback ────────────────────────────────────────────────────────────

  /**
   * Sends a bug report or feature request. If the network is down or the server
   * errors, the submission is saved and retried later (`status: "queued"`).
   * Throws for invalid input or a bad key.
   */
  async submitFeedback(input: SubmitFeedbackInput): Promise<SubmitFeedbackResult> {
    const title = (input.title ?? "").trim();
    const description = (input.description ?? "").trim();
    if (input.type !== "bug" && input.type !== "feature") {
      throw new ValidationError('type must be "bug" or "feature"', { code: "invalid_request" });
    }
    if (title.length < 3 || title.length > 200) {
      throw new ValidationError("title must be 3–200 characters", { code: "invalid_request" });
    }
    if (description.length > 5000) {
      throw new ValidationError("description must be at most 5000 characters", { code: "invalid_request" });
    }
    const category = input.category?.trim().slice(0, 50) || undefined;
    const files = input.screenshots ?? [];
    const limits = await this.uploadLimits();
    if (files.length > limits.max_screenshots) {
      throw new ValidationError(`At most ${limits.max_screenshots} screenshots`, { code: "invalid_request" });
    }
    const screenshots = await Promise.all(files.map(async (f) => blobToDataUrl(await this.compress(f))));

    const clientSubmissionId = uuidv4();
    const body: Omit<SubmitFeedbackBody, "screenshot_upload_ids"> = {
      client_submission_id: clientSubmissionId,
      type: input.type,
      title,
      description,
      platform: PLATFORM,
      device: collectDeviceInfo({ appVersion: this.options.appVersion, build: this.options.build }),
      ...(category ? { category } : {}),
    };

    this.queue.enqueue(body, screenshots);
    const outcome = await this.queue.send(clientSubmissionId);
    if (outcome.status === "sent") {
      // The queue's onSent handler emits "submitted".
      return { status: "sent", clientSubmissionId, itemId: outcome.item.id, item: outcome.item };
    }
    if (outcome.status === "queued") {
      this.log("submission queued", clientSubmissionId, outcome.error);
      this.events.emit("queued", { clientSubmissionId, error: outcome.error });
      return { status: "queued", clientSubmissionId, reason: outcome.error };
    }
    throw outcome.error;
  }

  /** Retries queued submissions that are due. */
  flushQueue(): Promise<void> {
    return this.queue.flush().catch((err) => this.log("queue flush failed", err));
  }

  /** Number of submissions waiting to be sent. */
  pendingCount(): number {
    return this.queue.size();
  }

  // ── Board, roadmap, votes ───────────────────────────────────────────────

  getBoard(opts: { sort?: "top" | "new"; cursor?: string; limit?: number } = {}): Promise<BoardPage> {
    return this.http.get<BoardPage>("/board", {
      query: { sort: opts.sort ?? "top", cursor: opts.cursor, limit: opts.limit ?? 25 },
    });
  }

  getRoadmap(): Promise<Roadmap> {
    return this.http.get<Roadmap>("/roadmap");
  }

  vote(itemId: string): Promise<VoteResult> {
    return this.http.post<VoteResult>(`/items/${encodeURIComponent(itemId)}/vote`);
  }

  unvote(itemId: string): Promise<VoteResult> {
    return this.http.delete<VoteResult>(`/items/${encodeURIComponent(itemId)}/vote`);
  }

  // ── Public board (<app>.feedbackos.dev) ─────────────────────────────────

  /** The public board config, refetched once if the cached copy says it is off. */
  private async publicBoard(forceRefresh = false): Promise<{ url: string } | null> {
    let config = await this.getConfig({ forceRefresh });
    if (!config.public_board?.enabled && !forceRefresh) config = await this.getConfig({ forceRefresh: true });
    return config.public_board?.enabled && config.public_board.url ? config.public_board : null;
  }

  /**
   * The hosted public board's URL (`https://<app>.feedbackos.dev`), or `null` when
   * the board isn't published. The URL carries no identity, so it is safe to share.
   */
  async getPublicBoardUrl(opts: { forceRefresh?: boolean } = {}): Promise<string | null> {
    return (await this.publicBoard(opts.forceRefresh))?.url ?? null;
  }

  /**
   * A one-time link to the public board, signed in as the current user so votes on
   * the web count as the same person. It expires after 5 minutes and works once:
   * open it right away and don't share it. Rejects with code `feature_disabled`
   * when the board isn't published.
   */
  async createPublicBoardLink(): Promise<BoardHandoff> {
    try {
      return await this.http.post<BoardHandoff>("/board-handoff");
    } catch (err) {
      throw err instanceof NotFoundError ? publicBoardOff() : err;
    }
  }

  /**
   * Opens the public board in a new tab, signed in as the current user. If the
   * signed link can't be created it opens the plain URL. Call it from a click
   * handler: the tab is opened before any network call so popup blockers allow it.
   * Resolves `false` when the browser blocked the tab. Rejects with code
   * `feature_disabled` (and closes the tab) when the board isn't published.
   */
  async openPublicBoard(): Promise<boolean> {
    const tab = typeof window === "undefined" ? null : window.open("about:blank", "_blank");
    if (!tab) return false;
    try {
      const board = await this.publicBoard();
      if (!board) throw publicBoardOff();
      let url = board.url;
      try {
        url = (await this.createPublicBoardLink()).url;
      } catch (err) {
        if (err instanceof FeedbackOSError && err.code === "feature_disabled") throw err;
        this.log("public board: signed link failed, opening plain URL", err);
      }
      tab.opener = null; // the board must not get a handle on this page
      tab.location.href = url;
      return true;
    } catch (err) {
      tab.close();
      throw err;
    }
  }

  // ── My requests (threads) ───────────────────────────────────────────────

  /** Number of this user's threads with unread replies. Also emits `unreadCount` when it changes. */
  async getUnreadCount(): Promise<number> {
    return this.setUnread((await this.http.get<{ count: number }>("/me/unread")).count);
  }

  /** This user's requests, plus requests they voted for that shipped (`relation: "voted"`). */
  async getMyItems(): Promise<MyItem[]> {
    return (await this.http.get<{ data: MyItem[] }>("/me/items")).data;
  }

  getThread(itemId: string): Promise<Thread> {
    return this.http.get<Thread>(`/me/items/${encodeURIComponent(itemId)}`);
  }

  async sendReply(itemId: string, body: string): Promise<ThreadReply> {
    const text = (body ?? "").trim();
    if (!text || text.length > 5000) {
      throw new ValidationError("reply must be 1–5000 characters", { code: "invalid_request" });
    }
    return this.http.post<ThreadReply>(`/me/items/${encodeURIComponent(itemId)}/replies`, { body: text });
  }

  /** Marks a thread read, then resyncs the unread count (emits `unreadCount` when it changed). */
  async markThreadRead(itemId: string): Promise<void> {
    await this.http.post<void>(`/me/items/${encodeURIComponent(itemId)}/read`);
    await this.refreshUnread();
  }

  // ── Headless controllers ────────────────────────────────────────────────

  /** State container for "My requests" and a thread, with live refresh. Call `dispose()` when done. */
  createThreadsController(): ThreadsController {
    return new ThreadsController(this);
  }

  /** State container for the board (sort, paging, votes) and roadmap. */
  createBoardController(opts?: BoardControllerOptions): BoardController {
    return new BoardController(this, opts);
  }

  // ── Internals ───────────────────────────────────────────────────────────

  /** Forget the device id, identity and queued submissions in this browser. */
  clearLocalData(): void {
    this.queue.clear();
    this.session.reset();
    this.identity.clear();
    this.store.remove(IDENTIFIED_KEY);
  }

  log(...args: unknown[]): void {
    if (this.options.debug) console.debug("[FeedbackOS]", ...args);
  }
}

function publicBoardOff(): FeedbackOSError {
  return new FeedbackOSError(
    "The public board is not published for this app. Publish it in the dashboard under Settings → Public board.",
    { code: "feature_disabled", status: 404 },
  );
}
