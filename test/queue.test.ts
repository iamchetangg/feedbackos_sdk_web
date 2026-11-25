import { describe, expect, it, vi } from "vitest";
import { MemoryStore } from "../src/core/storage";
import { DEFAULT_TTL_MS, SubmissionQueue, backoffMs } from "../src/core/queue";
import {
  AuthenticationError,
  NetworkError,
  RateLimitError,
  ServerError,
  UploadNotFoundError,
  ValidationError,
} from "../src/core/errors";
import type { SubmitFeedbackBody, SubmittedItem } from "../src/core/types";

const ITEM: SubmittedItem = {
  id: "item-1",
  type: "bug",
  title: "Broken",
  description: "",
  category: null,
  platform: "web",
  status: "open",
  is_public: false,
  created_at: "2026-11-25T00:00:00Z",
};

function body(id: string) {
  return {
    client_submission_id: id,
    type: "bug" as const,
    title: "Broken",
    description: "",
    platform: "web",
    device: { os_version: "macOS", app_version: "1.0", device_model: "Chrome 131" },
  };
}

function setup(opts: { user?: string | null } = {}) {
  let now = 1_000_000;
  let user: string | null = opts.user ?? null;
  const submit = vi.fn<(b: SubmitFeedbackBody) => Promise<SubmittedItem>>(async () => ITEM);
  const uploadDataUrl = vi.fn(async (d: string) => `up-${d.length}`);
  const onSent = vi.fn();
  const onDropped = vi.fn();
  const store = new MemoryStore();
  const queue = new SubmissionQueue({
    store,
    scope: "fos_pk_test",
    submit,
    uploadDataUrl,
    currentUserId: () => user,
    now: () => now,
    random: () => 0.5, // no jitter
    onSent,
    onDropped,
  });
  return {
    queue,
    store,
    submit,
    uploadDataUrl,
    onSent,
    onDropped,
    tick: (ms: number) => (now += ms),
    setUser: (u: string | null) => (user = u),
    now: () => now,
  };
}

describe("backoffMs", () => {
  it("doubles from 5s and caps at 1h", () => {
    const r = () => 0.5;
    expect(backoffMs(1, r)).toBe(5_000);
    expect(backoffMs(2, r)).toBe(10_000);
    expect(backoffMs(5, r)).toBe(80_000);
    expect(backoffMs(30, r)).toBe(3_600_000);
  });
  it("applies ±20% jitter", () => {
    expect(backoffMs(1, () => 0)).toBe(4_000);
    expect(backoffMs(1, () => 0.999999)).toBe(6_000);
  });
});

describe("SubmissionQueue", () => {
  it("sends and removes an item", async () => {
    const t = setup();
    t.queue.enqueue(body("sub-00001"), []);
    const out = await t.queue.send("sub-00001");
    expect(out).toEqual({ status: "sent", item: ITEM });
    expect(t.queue.size()).toBe(0);
    expect(t.onSent).toHaveBeenCalledWith("sub-00001", ITEM);
    expect(t.submit.mock.calls[0]![0].screenshot_upload_ids).toEqual([]);
  });

  it("uploads pending screenshots before submitting", async () => {
    const t = setup();
    t.queue.enqueue(body("sub-00001"), ["data:image/jpeg;base64,AA", "data:image/jpeg;base64,AAAA"]);
    await t.queue.send("sub-00001");
    expect(t.uploadDataUrl).toHaveBeenCalledTimes(2);
    expect(t.submit.mock.calls[0]![0].screenshot_upload_ids).toEqual(["up-25", "up-27"]);
  });

  it("keeps uploaded ids across retries and re-uploads after upload_not_found", async () => {
    const t = setup();
    t.queue.enqueue(body("sub-00001"), ["data:image/jpeg;base64,AA"]);
    t.submit.mockRejectedValueOnce(new ServerError("boom", { code: "internal_error", status: 500 }));
    expect((await t.queue.send("sub-00001")).status).toBe("queued");
    expect(t.queue.list()[0]!.screenshots[0]!.uploadId).toBe("up-25");

    t.submit.mockRejectedValueOnce(new UploadNotFoundError("gone", { code: "upload_not_found", status: 422 }));
    expect((await t.queue.send("sub-00001")).status).toBe("queued");
    expect(t.queue.list()[0]!.screenshots[0]!.uploadId).toBeUndefined();
    expect(t.uploadDataUrl).toHaveBeenCalledTimes(1);

    await t.queue.send("sub-00001");
    expect(t.uploadDataUrl).toHaveBeenCalledTimes(2);
    expect(t.queue.size()).toBe(0);
  });

  it("backs off on network errors", async () => {
    const t = setup();
    t.queue.enqueue(body("sub-00001"), []);
    t.submit.mockRejectedValueOnce(new NetworkError("offline", { code: "network_error" }));
    const out = await t.queue.send("sub-00001");
    expect(out.status).toBe("queued");
    const q = t.queue.list()[0]!;
    expect(q.attempts).toBe(1);
    expect(q.nextAttemptAt).toBe(t.now() + 5_000);
    expect(q.lastErrorCode).toBe("network_error");
  });

  it("honours Retry-After", async () => {
    const t = setup();
    t.queue.enqueue(body("sub-00001"), []);
    t.submit.mockRejectedValueOnce(new RateLimitError("slow", { code: "rate_limited", status: 429, retryAfter: 30 }));
    await t.queue.send("sub-00001");
    expect(t.queue.list()[0]!.nextAttemptAt).toBe(t.now() + 30_000);
  });

  it("pauses 5 minutes on auth errors and reports failure", async () => {
    const t = setup();
    t.queue.enqueue(body("sub-00001"), []);
    t.submit.mockRejectedValueOnce(new AuthenticationError("bad key", { code: "invalid_key", status: 401 }));
    const out = await t.queue.send("sub-00001");
    expect(out.status).toBe("failed");
    expect(t.queue.list()[0]!.nextAttemptAt).toBe(t.now() + 300_000);
  });

  it("drops permanently invalid items", async () => {
    const t = setup();
    t.queue.enqueue(body("sub-00001"), []);
    t.submit.mockRejectedValueOnce(new ValidationError("bad", { code: "invalid_request", status: 400 }));
    const out = await t.queue.send("sub-00001");
    expect(out.status).toBe("failed");
    expect(t.queue.size()).toBe(0);
    expect(t.onDropped).toHaveBeenCalled();
  });

  it("flush sends only due items for the current user and expires old ones", async () => {
    const t = setup({ user: "alice" });
    t.queue.enqueue(body("old-00001"), []);
    t.tick(DEFAULT_TTL_MS + 1);
    t.queue.enqueue(body("alice-0001"), []);
    t.setUser("bob");
    t.queue.enqueue(body("bob-00001"), []);
    t.setUser("alice");

    await t.queue.flush();
    expect(t.submit.mock.calls.map((c) => c[0].client_submission_id)).toEqual(["alice-0001"]);
    expect(t.queue.list().map((i) => i.id)).toEqual(["bob-00001"]);
  });

  it("flush skips items that are not yet due and stops on network errors", async () => {
    const t = setup();
    t.queue.enqueue(body("a-0000001"), []);
    t.tick(1);
    t.queue.enqueue(body("b-0000001"), []);
    t.submit.mockRejectedValue(new NetworkError("offline", { code: "network_error" }));
    await t.queue.flush();
    expect(t.submit).toHaveBeenCalledTimes(1);

    t.submit.mockClear();
    await t.queue.flush();
    expect(t.submit).toHaveBeenCalledTimes(1); // only b, a is backing off
    expect(t.queue.nextDueAt()).toBeGreaterThan(t.now());
  });

  it("evicts the oldest item past the cap", () => {
    const t = setup();
    for (let i = 0; i < 22; i++) {
      t.queue.enqueue(body(`sub-${String(i).padStart(5, "0")}`), []);
      t.tick(1);
    }
    const ids = t.queue.list().map((i) => i.id);
    expect(ids).toHaveLength(20);
    expect(ids[0]).toBe("sub-00002");
  });

  it("survives corrupt storage", () => {
    const t = setup();
    t.store.set("fos_queue_v1:fos_pk_test", "{nope");
    expect(t.queue.size()).toBe(0);
  });
});
