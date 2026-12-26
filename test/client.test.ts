import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackOS, FeedbackOSClient, ValidationError } from "../src";
import { MemoryStore } from "../src/core/storage";
import { caught, json } from "./helpers";

const KEY = "fos_pk_test12345";
const CONFIG = {
  app_id: "11111111-1111-4111-8111-111111111111",
  config_version: 1,
  enabled: true,
  branding: true,
  board: { enabled: true },
  roadmap: { enabled: false },
  categories: ["UI", "Billing"],
  statuses: ["open", "planned", "in_progress", "shipped", "closed"],
  limits: { max_screenshots: 3, max_screenshot_bytes: 5_242_880, screenshot_types: ["image/jpeg", "image/png"] },
};

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;

function makeFetch(routes: Record<string, Handler>) {
  return vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const key = `${init.method ?? "GET"} ${url.pathname.replace("/v1/sdk", "")}`;
    const handler = routes[key] ?? Object.entries(routes).find(([k]) => key.startsWith(k.replace(/\*$/, "")) && k.endsWith("*"))?.[1];
    if (!handler) return json(404, { error: { code: "not_found", message: key } });
    return handler(url, init);
  });
}

function submitted(body: Record<string, unknown>) {
  return json(201, {
    id: "22222222-2222-4222-8222-222222222222",
    type: body.type,
    title: body.title,
    description: body.description,
    category: body.category ?? null,
    platform: "web",
    status: "open",
    is_public: false,
    created_at: "2026-11-25T00:00:00Z",
  });
}

function newClient(routes: Record<string, Handler>, extra: Partial<ConstructorParameters<typeof FeedbackOSClient>[0]> = {}) {
  const f = makeFetch({ [`GET /config/${KEY}`]: () => json(200, CONFIG), ...routes });
  const storage = new MemoryStore();
  const client = new FeedbackOSClient({
    publishableKey: KEY,
    fetch: f as unknown as typeof fetch,
    storage,
    autoFlush: false,
    compressImage: async (b) => b,
    ...extra,
  });
  return { client, f, storage };
}

afterEach(() => FeedbackOS.reset());

describe("FeedbackOSClient", () => {
  it("rejects malformed keys", () => {
    expect(() => new FeedbackOSClient({ publishableKey: "sk_live_x" })).toThrow(ValidationError);
  });

  it("submits feedback with web platform and device info", async () => {
    let sent: Record<string, unknown> = {};
    const { client } = newClient({
      "POST /feedback": (_u, init) => {
        sent = JSON.parse(String(init.body));
        return submitted(sent);
      },
    });
    const events: unknown[] = [];
    client.events.on("submitted", (e) => events.push(e));

    const res = await client.submitFeedback({ type: "bug", title: "  Crash on save ", description: "x", category: "UI" });
    expect(res.status).toBe("sent");
    expect(sent).toMatchObject({
      type: "bug",
      title: "Crash on save",
      description: "x",
      category: "UI",
      platform: "web",
      screenshot_upload_ids: [],
    });
    expect(sent.client_submission_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.device).toHaveProperty("os_version");
    expect(sent.device).toHaveProperty("app_version", "web");
    expect(events).toHaveLength(1);
    expect(client.pendingCount()).toBe(0);
  });

  it("sends the running app version with every keyed request, never with the config", async () => {
    const calls: Array<{ path: string; headers: Record<string, string> }> = [];
    const f = vi.fn(async (input: string, init: RequestInit = {}) => {
      calls.push({ path: new URL(input).pathname, headers: init.headers as Record<string, string> });
      return json(200, { count: 0, data: [], session_token: "t", expires_at: new Date(Date.now() + 1.7e6).toISOString() });
    });
    const c = new FeedbackOSClient({
      publishableKey: KEY,
      fetch: f as unknown as typeof fetch,
      storage: new MemoryStore(),
      appVersion: "2.4.1 – beta ✨",
      build: "87",
    });
    await c.getUnreadCount();
    await c.getMyItems();
    await c.getConfig();
    const keyed = calls.filter((x) => !x.path.includes("/config/"));
    expect(keyed.map((x) => x.path)).toContain("/v1/sdk/me/items");
    for (const { headers } of keyed) {
      expect(headers).toMatchObject({
        "X-FeedbackOS-Platform": "web",
        "X-FeedbackOS-App-Version": "2.4.1 beta", // header-safe
        "X-FeedbackOS-App-Build": "87",
      });
    }
    const config = calls.find((x) => x.path.includes("/config/"))!;
    expect(Object.keys(config.headers).join()).not.toMatch(/X-FeedbackOS/);
  });

  it("uploads screenshots and attaches their ids", async () => {
    let sent: Record<string, unknown> = {};
    const { client, f } = newClient({
      "POST /uploads": () =>
        json(201, { upload_id: "33333333-3333-4333-8333-333333333333", method: "PUT", url: "https://r2.example/u", headers: {}, expires_at: "" }),
      "PUT /u": () => new Response(null, { status: 200 }),
      "POST /feedback": (_u, init) => {
        sent = JSON.parse(String(init.body));
        return submitted(sent);
      },
    });
    await client.submitFeedback({
      type: "feature",
      title: "Dark mode",
      screenshots: [new Blob(["png"], { type: "image/png" })],
    });
    expect(sent.screenshot_upload_ids).toEqual(["33333333-3333-4333-8333-333333333333"]);
    expect(f.mock.calls.some(([u, i]) => u === "https://r2.example/u" && i?.method === "PUT")).toBe(true);
  });

  it("queues when offline and delivers on flush", async () => {
    let online = false;
    const { client } = newClient({
      "POST /feedback": (_u, init) => {
        if (!online) throw new TypeError("Failed to fetch");
        return submitted(JSON.parse(String(init.body)));
      },
    });
    const queued = vi.fn();
    const delivered = vi.fn();
    client.events.on("queued", queued);
    client.events.on("submitted", delivered);

    const res = await client.submitFeedback({ type: "bug", title: "Offline bug" });
    expect(res.status).toBe("queued");
    expect(queued).toHaveBeenCalled();
    expect(client.pendingCount()).toBe(1);

    online = true;
    vi.useFakeTimers({ now: Date.now() + 10_000 });
    try {
      await client.flushQueue();
    } finally {
      vi.useRealTimers();
    }
    expect(client.pendingCount()).toBe(0);
    expect(delivered).toHaveBeenCalledTimes(1);
  });

  it("throws on validation errors without queueing", async () => {
    const { client, f } = newClient({});
    const err = await caught(client.submitFeedback({ type: "bug", title: "no" }));
    expect(err).toBeInstanceOf(ValidationError);
    expect(f).not.toHaveBeenCalled();
    expect(client.pendingCount()).toBe(0);
  });

  it("throws and drops when the server rejects the body", async () => {
    const { client } = newClient({
      "POST /feedback": () => json(400, { error: { code: "invalid_request", message: "bad" } }),
    });
    const err = await caught(client.submitFeedback({ type: "bug", title: "Valid title" }));
    expect(err).toBeInstanceOf(ValidationError);
    expect(client.pendingCount()).toBe(0);
  });

  it("rejects too many screenshots", async () => {
    const { client } = newClient({});
    const img = new Blob(["x"], { type: "image/png" });
    const err = await caught(client.submitFeedback({ type: "bug", title: "Too many", screenshots: [img, img, img, img] }));
    expect(err.message).toContain("At most 3");
  });

  it("identify only calls the API when the id changes, and persists", async () => {
    const identify = vi.fn((_u: URL, _i: RequestInit) => new Response(null, { status: 204 }));
    const { client, storage, f } = newClient({ "POST /identify": identify });
    await client.identify("user_1");
    await client.identify("user_1");
    expect(identify).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(identify.mock.calls[0]![1].body))).toEqual({ external_user_id: "user_1" });

    const again = new FeedbackOSClient({ publishableKey: KEY, fetch: f as unknown as typeof fetch, storage, autoFlush: false });
    expect(again.getUserId()).toBe("user_1");
    expect(again.getDeviceId()).toBe(client.getDeviceId());
    await again.identify("user_1");
    expect(identify).toHaveBeenCalledTimes(1);

    await again.clearIdentity();
    expect(JSON.parse(String(identify.mock.calls[1]![1].body))).toEqual({ external_user_id: null });
    expect(again.getUserId()).toBeNull();
  });

  it("caches config and retries after failure", async () => {
    let fail = true;
    const { client, f } = newClient({
      [`GET /config/${KEY}`]: () => (fail ? json(500, null) : json(200, CONFIG)),
    });
    await expect(client.getConfig()).rejects.toThrow();
    fail = false;
    const c = await client.getConfig();
    expect(c.categories).toEqual(["UI", "Billing"]);
    await client.getConfig();
    expect(f).toHaveBeenCalledTimes(2);
    const [, init] = f.mock.calls[1]!;
    expect(init!.headers).not.toHaveProperty("X-FeedbackOS-Key");
  });

  it("covers board, votes and threads", async () => {
    const { client, f } = newClient({
      "GET /board": (u) => json(200, { data: [], next_cursor: u.searchParams.get("sort") }),
      "POST /items/abc/vote": () => json(200, { vote_count: 2, has_voted: true }),
      "DELETE /items/abc/vote": () => json(200, { vote_count: 1, has_voted: false }),
      "GET /me/unread": () => json(200, { count: 3 }),
      "GET /me/items": () => json(200, { data: [{ id: "abc" }] }),
      "GET /me/items/abc": () => json(200, { id: "abc", replies: [], events: [] }),
      "POST /me/items/abc/replies": (_u, i) => json(201, { id: "r", author: "me", body: JSON.parse(String(i.body)).body, created_at: "" }),
      "POST /me/items/abc/read": () => new Response(null, { status: 204 }),
      "GET /roadmap": () => json(200, { planned: [], in_progress: [], shipped: [] }),
    });
    expect((await client.getBoard({ sort: "new" })).next_cursor).toBe("new");
    expect(await client.vote("abc")).toEqual({ vote_count: 2, has_voted: true });
    expect((await client.unvote("abc")).has_voted).toBe(false);
    expect(await client.getUnreadCount()).toBe(3);
    expect(await client.getMyItems()).toEqual([{ id: "abc" }]);
    expect((await client.getThread("abc")).id).toBe("abc");
    expect((await client.sendReply("abc", " hi ")).body).toBe("hi");
    await expect(client.markThreadRead("abc")).resolves.toBeUndefined();
    expect((await client.getRoadmap()).planned).toEqual([]);
    expect(f.mock.calls.every(([, i]) => i?.method !== undefined)).toBe(true);
  });
});

describe("FeedbackOS singleton", () => {
  it("throws before init", () => {
    expect(() => FeedbackOS.getDeviceId()).toThrow(/init/);
  });

  it("init is idempotent for the same key and strict for another", () => {
    const f = makeFetch({ [`GET /config/${KEY}`]: () => json(200, CONFIG) }) as unknown as typeof fetch;
    const a = FeedbackOS.init({ publishableKey: KEY, fetch: f, storage: new MemoryStore(), autoFlush: false });
    expect(FeedbackOS.init({ publishableKey: KEY })).toBe(a);
    expect(() => FeedbackOS.init({ publishableKey: "fos_pk_other12345" })).toThrow(/reset/);
    FeedbackOS.reset();
    expect(FeedbackOS.isInitialized).toBe(false);
  });
});
