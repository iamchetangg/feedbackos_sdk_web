import {
  AuthenticationError,
  FeedbackOSError,
  RateLimitError,
  SubscriptionError,
  UploadInvalidError,
  UploadNotFoundError,
  isRetryable,
} from "./errors";
import type { KeyValueStore } from "./storage";
import type { SubmitFeedbackBody, SubmittedItem } from "./types";

export const QUEUE_KEY_PREFIX = "fos_queue_v1:";
export const DEFAULT_MAX_ITEMS = 20;
export const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 60 * 60 * 1000;
const AUTH_RETRY_MS = 5 * 60 * 1000;
const BATCH_SIZE = 20;

export interface QueuedScreenshot {
  /** Compressed image as a data URL, kept until the submission succeeds. */
  dataUrl: string;
  /** Upload id from a successful upload; cleared when the server says it expired. */
  uploadId?: string;
}

export interface QueuedSubmission {
  body: Omit<SubmitFeedbackBody, "screenshot_upload_ids">;
  screenshots: QueuedScreenshot[];
  /** The identified user when the item was created. Only replayed while that user is active. */
  externalUserId: string | null;
  /** Screenshots are held in memory only (`persistScreenshots: false`); lost on reload. */
  screenshotsInMemory?: boolean;
  createdAt: number;
  nextAttemptAt: number;
  attempts: number;
  lastErrorCode?: string;
}

export type SendOutcome =
  | { status: "sent"; item: SubmittedItem }
  | { status: "queued"; error: FeedbackOSError }
  | { status: "failed"; error: FeedbackOSError };

export interface QueueDeps {
  store: KeyValueStore;
  /** Scopes the queue to one publishable key. */
  scope: string;
  submit: (body: SubmitFeedbackBody) => Promise<SubmittedItem>;
  uploadDataUrl: (dataUrl: string) => Promise<string>;
  currentUserId: () => string | null;
  now?: () => number;
  random?: () => number;
  maxItems?: number;
  ttlMs?: number;
  onSent?: (id: string, item: SubmittedItem) => void;
  onDropped?: (id: string, error: FeedbackOSError) => void;
  /** Keep screenshot data in storage until delivery (default true). False = memory only. */
  persistScreenshots?: boolean;
}

export function backoffMs(attempts: number, random: () => number = Math.random): number {
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
  const jitter = 1 + (random() * 0.4 - 0.2);
  return Math.round(base * jitter);
}

/**
 * Persist-before-send queue for feedback submissions.
 * Behaviour follows the Flutter SDK's queue_sync_engine: exponential backoff for
 * network/5xx errors, Retry-After for 429, a 5 minute pause on 401/402, and
 * permanent failure for validation errors.
 */
export class SubmissionQueue {
  private readonly d: Required<Omit<QueueDeps, "onSent" | "onDropped">> & Pick<QueueDeps, "onSent" | "onDropped">;
  private flushing: Promise<void> | null = null;
  private readonly inFlight = new Set<string>();
  /** Screenshots of items queued with `persistScreenshots: false`. */
  private readonly memoryShots = new Map<string, QueuedScreenshot[]>();

  constructor(deps: QueueDeps) {
    this.d = {
      now: () => Date.now(),
      random: () => Math.random(),
      maxItems: DEFAULT_MAX_ITEMS,
      ttlMs: DEFAULT_TTL_MS,
      persistScreenshots: true,
      ...deps,
    };
  }

  private get key() {
    return QUEUE_KEY_PREFIX + this.d.scope;
  }

  private load(): Record<string, QueuedSubmission> {
    try {
      const raw = this.d.store.get(this.key);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, QueuedSubmission>) : {};
    } catch {
      return {};
    }
  }

  private save(items: Record<string, QueuedSubmission>) {
    if (Object.keys(items).length === 0) this.d.store.remove(this.key);
    else this.d.store.set(this.key, JSON.stringify(items));
  }

  private patch(id: string, fn: (item: QueuedSubmission) => QueuedSubmission | null) {
    const items = this.load();
    const current = items[id];
    if (!current) return;
    const next = fn(current);
    if (next) items[id] = next;
    else delete items[id];
    this.save(items);
  }

  /** Pending submissions, oldest first. */
  list(): Array<QueuedSubmission & { id: string }> {
    return Object.entries(this.load())
      .map(([id, item]) => ({ id, ...item }))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  size(): number {
    return Object.keys(this.load()).length;
  }

  clear(): void {
    this.d.store.remove(this.key);
    this.memoryShots.clear();
  }

  /** Gives anonymous submissions to the user who just identified on this device. */
  reassignAnonymous(toUserId: string): void {
    const items = this.load();
    let changed = false;
    for (const item of Object.values(items)) {
      if (item.externalUserId === null) {
        item.externalUserId = toUserId;
        changed = true;
      }
    }
    if (changed) this.save(items);
  }

  /** Deletes a user's unsent submissions (on logout). Returns their ids. */
  removeForUser(userId: string): string[] {
    const items = this.load();
    const ids = Object.keys(items).filter((id) => items[id]!.externalUserId === userId);
    for (const id of ids) {
      delete items[id];
      this.memoryShots.delete(id);
    }
    if (ids.length) this.save(items);
    return ids;
  }

  private screenshotsOf(id: string, item: QueuedSubmission): QueuedScreenshot[] {
    // After a reload the in-memory screenshots are gone: send the report without them.
    return item.screenshotsInMemory ? (this.memoryShots.get(id) ?? []) : item.screenshots;
  }

  /** Saves a submission. When full, the oldest item is evicted. */
  enqueue(body: QueuedSubmission["body"], screenshots: string[]): void {
    const items = this.load();
    const now = this.d.now();
    const shots = screenshots.map((dataUrl) => ({ dataUrl }));
    const inMemory = !this.d.persistScreenshots && shots.length > 0;
    if (inMemory) this.memoryShots.set(body.client_submission_id, shots);
    items[body.client_submission_id] = {
      body,
      screenshots: inMemory ? [] : shots,
      ...(inMemory ? { screenshotsInMemory: true } : {}),
      externalUserId: this.d.currentUserId(),
      createdAt: now,
      nextAttemptAt: now,
      attempts: 0,
    };
    const ids = Object.keys(items).sort((a, b) => items[a]!.createdAt - items[b]!.createdAt);
    while (ids.length > this.d.maxItems) {
      const evicted = ids.shift()!;
      delete items[evicted];
      this.memoryShots.delete(evicted);
    }
    this.save(items);
  }

  /** Tries to deliver one queued submission now. */
  async send(id: string): Promise<SendOutcome> {
    const item = this.load()[id];
    if (!item) {
      return { status: "failed", error: new FeedbackOSError("Submission not found in queue", { code: "not_queued" }) };
    }
    if (this.inFlight.has(id)) {
      return { status: "queued", error: new FeedbackOSError("Submission already sending", { code: "in_flight" }) };
    }
    this.inFlight.add(id);
    try {
      return await this.attempt(id, item);
    } finally {
      this.inFlight.delete(id);
    }
  }

  private async attempt(id: string, item: QueuedSubmission): Promise<SendOutcome> {
    try {
      const screenshots = [...this.screenshotsOf(id, item)];
      for (let i = 0; i < screenshots.length; i++) {
        const s = screenshots[i]!;
        if (s.uploadId) continue;
        const uploadId = await this.d.uploadDataUrl(s.dataUrl);
        screenshots[i] = { ...s, uploadId };
        if (item.screenshotsInMemory) this.memoryShots.set(id, [...screenshots]);
        else this.patch(id, (cur) => ({ ...cur, screenshots: [...screenshots] }));
      }
      const result = await this.d.submit({
        ...item.body,
        screenshot_upload_ids: screenshots.map((s) => s.uploadId!),
      });
      this.patch(id, () => null);
      this.memoryShots.delete(id);
      this.d.onSent?.(id, result);
      return { status: "sent", item: result };
    } catch (raw) {
      const error =
        raw instanceof FeedbackOSError
          ? raw
          : new FeedbackOSError(raw instanceof Error ? raw.message : "Unknown error", { code: "unknown" });
      return this.handleFailure(id, error);
    }
  }

  private handleFailure(id: string, error: FeedbackOSError): SendOutcome {
    const now = this.d.now();

    if (error instanceof UploadNotFoundError || error instanceof UploadInvalidError) {
      // Reservations expire after ~15 minutes: upload again on the next attempt.
      const mem = this.memoryShots.get(id);
      if (mem) this.memoryShots.set(id, mem.map(({ dataUrl }) => ({ dataUrl })));
      this.patch(id, (cur) => ({
        ...cur,
        screenshots: cur.screenshots.map(({ dataUrl }) => ({ dataUrl })),
        attempts: cur.attempts + 1,
        nextAttemptAt: now + backoffMs(cur.attempts + 1, this.d.random),
        lastErrorCode: error.code,
      }));
      return { status: "queued", error };
    }

    if (error instanceof AuthenticationError || error instanceof SubscriptionError) {
      this.patch(id, (cur) => ({
        ...cur,
        attempts: cur.attempts + 1,
        nextAttemptAt: now + AUTH_RETRY_MS,
        lastErrorCode: error.code,
      }));
      return { status: "failed", error };
    }

    if (error instanceof RateLimitError) {
      this.patch(id, (cur) => ({
        ...cur,
        attempts: cur.attempts + 1,
        nextAttemptAt:
          now + (error.retryAfter !== undefined ? error.retryAfter * 1000 : backoffMs(cur.attempts + 1, this.d.random)),
        lastErrorCode: error.code,
      }));
      return { status: "queued", error };
    }

    if (isRetryable(error)) {
      this.patch(id, (cur) => ({
        ...cur,
        attempts: cur.attempts + 1,
        nextAttemptAt: now + backoffMs(cur.attempts + 1, this.d.random),
        lastErrorCode: error.code,
      }));
      return { status: "queued", error };
    }

    // Validation, payload too large, storage full, etc.: retrying will not help.
    this.patch(id, () => null);
    this.memoryShots.delete(id);
    this.d.onDropped?.(id, error);
    return { status: "failed", error };
  }

  /** Sends every due item. Concurrent calls share one run. */
  flush(): Promise<void> {
    if (!this.flushing) {
      this.flushing = this.run().finally(() => {
        this.flushing = null;
      });
    }
    return this.flushing;
  }

  private async run(): Promise<void> {
    const now = this.d.now();
    const items = this.load();
    let changed = false;
    for (const [id, item] of Object.entries(items)) {
      if (now - item.createdAt > this.d.ttlMs) {
        delete items[id];
        this.memoryShots.delete(id);
        changed = true;
      }
    }
    if (changed) this.save(items);

    const user = this.d.currentUserId();
    const due = this.list()
      .filter((i) => i.nextAttemptAt <= now && i.externalUserId === user)
      .slice(0, BATCH_SIZE);

    for (const item of due) {
      const outcome = await this.send(item.id);
      if (outcome.status === "sent") continue;
      const e = outcome.error;
      // Stop the run when every following request would fail the same way.
      if (e instanceof RateLimitError || e instanceof AuthenticationError || e instanceof SubscriptionError) break;
      if (e.code === "network_error" || e.code === "timeout") break;
    }
  }

  /** Earliest `nextAttemptAt` among items the current user can send, or null. */
  nextDueAt(): number | null {
    const user = this.d.currentUserId();
    const times = this.list()
      .filter((i) => i.externalUserId === user)
      .map((i) => i.nextAttemptAt);
    return times.length ? Math.min(...times) : null;
  }
}
