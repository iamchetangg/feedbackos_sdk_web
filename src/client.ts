import { collectDeviceInfo, PLATFORM } from "./core/device";
import { Emitter } from "./core/emitter";
import { FeedbackOSError, ValidationError } from "./core/errors";
import { HttpClient } from "./core/http";
import { IdentityStore, uuidv4 } from "./core/identity";
import { SubmissionQueue } from "./core/queue";
import { BrowserStore, type KeyValueStore } from "./core/storage";
import type {
  BoardPage,
  FeedbackType,
  PingResponse,
  Roadmap,
  SdkConfig,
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
  /** Your app's version, shown with each report. Defaults to `"web"`. */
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
  open: { type?: FeedbackType };
  close: Record<string, never>;
}

/**
 * Headless FeedbackOS client. Most apps use the `FeedbackOS` singleton instead,
 * which wraps one client and the widget.
 */
export class FeedbackOSClient {
  readonly publishableKey: string;
  readonly events = new Emitter<ClientEvents>();
  private readonly http: HttpClient;
  private readonly identity: IdentityStore;
  private readonly store: KeyValueStore;
  private readonly queue: SubmissionQueue;
  private readonly compress: Compressor;
  private readonly options: ClientOptions;
  private configPromise: Promise<SdkConfig> | null = null;
  private config: SdkConfig | null = null;
  private teardown: Array<() => void> = [];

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
      fetch: options.fetch,
    });
    this.queue = new SubmissionQueue({
      store: this.store,
      scope: key,
      submit: (body) => this.http.post<SubmittedItem>("/feedback", body),
      uploadDataUrl: async (dataUrl) =>
        uploadScreenshot(this.http, dataUrlToBlob(dataUrl), await this.uploadLimits(), async (b) => b),
      currentUserId: () => this.identity.getExternalUserId(),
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

  /** Starts background retries of queued submissions. Called by `FeedbackOS.init`. */
  start(): void {
    this.flushQueue();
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
    for (const fn of this.teardown.splice(0)) fn();
    this.events.clear();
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
  async identify(externalUserId: string): Promise<void> {
    const id = String(externalUserId ?? "").trim();
    if (!id || id.length > 255) {
      throw new ValidationError("externalUserId must be 1–255 characters", { code: "invalid_request" });
    }
    if (this.store.get(IDENTIFIED_KEY) === id) {
      this.identity.setExternalUserId(id);
      return;
    }
    await this.http.post("/identify", { external_user_id: id });
    this.identity.setExternalUserId(id);
    this.store.set(IDENTIFIED_KEY, id);
    this.flushQueue();
  }

  /** Unlinks the user (call on logout). */
  async clearIdentity(): Promise<void> {
    if (this.identity.getExternalUserId() === null && this.store.get(IDENTIFIED_KEY) === null) return;
    await this.http.post("/identify", { external_user_id: null });
    this.identity.setExternalUserId(null);
    this.store.remove(IDENTIFIED_KEY);
    this.flushQueue();
  }

  /** Erases this end user's data on the server and forgets the local identity. */
  async deleteMe(): Promise<void> {
    await this.http.delete("/me");
    this.queue.clear();
    this.identity.clear();
    this.store.remove(IDENTIFIED_KEY);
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

  // ── My requests (threads) ───────────────────────────────────────────────

  async getUnreadCount(): Promise<number> {
    return (await this.http.get<{ count: number }>("/me/unread")).count;
  }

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

  markThreadRead(itemId: string): Promise<void> {
    return this.http.post<void>(`/me/items/${encodeURIComponent(itemId)}/read`);
  }

  // ── Internals ───────────────────────────────────────────────────────────

  /** Forget the device id, identity and queued submissions in this browser. */
  clearLocalData(): void {
    this.queue.clear();
    this.identity.clear();
    this.store.remove(IDENTIFIED_KEY);
  }

  log(...args: unknown[]): void {
    if (this.options.debug) console.debug("[FeedbackOS]", ...args);
  }
}
