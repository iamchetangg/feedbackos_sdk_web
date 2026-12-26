import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackOSClient, type MyItem, type Thread } from "../src";
import { MemoryStore } from "../src/core/storage";
import { json } from "./helpers";

const KEY = "fos_pk_test12345";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function item(id: string, over: Partial<MyItem> = {}): MyItem {
  return {
    id,
    type: "bug",
    title: `Item ${id.slice(0, 1)}`,
    status: "open",
    has_unread: false,
    last_activity_at: "2026-11-20T10:00:00Z",
    created_at: "2026-11-20T10:00:00Z",
    ...over,
  };
}

// Tiny fake of /v1/sdk/me/*.
let items: MyItem[];
let threads: Record<string, Thread>;
let replyStatus: number;
let replyGate: Promise<void> | null;
const calls: string[] = [];

const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
  const path = new URL(input).pathname.replace("/v1/sdk", "");
  const method = init.method ?? "GET";
  calls.push(`${method} ${path}`);
  if (path === "/me/items") return json(200, { data: items });
  if (path === "/me/unread") return json(200, { count: items.filter((i) => i.has_unread).length });
  const m = path.match(/^\/me\/items\/([^/]+)(\/read|\/replies)?$/);
  if (m) {
    const id = m[1]!;
    if (m[2] === "/read") {
      items = items.map((i) => (i.id === id ? { ...i, has_unread: false } : i));
      return json(204, null);
    }
    if (m[2] === "/replies") {
      if (replyGate) await replyGate;
      if (replyStatus >= 400) return json(replyStatus, { error: { code: "invalid_request", message: "nope" } });
      const body = JSON.parse(String(init.body)).body as string;
      const reply = { id: `r${threads[id]!.replies.length}`, author: "me" as const, body, created_at: "2026-11-21T10:00:00Z" };
      threads[id] = { ...threads[id]!, replies: [...threads[id]!.replies, reply] };
      return json(201, reply);
    }
    return threads[id] ? json(200, threads[id]) : json(404, { error: { code: "not_found", message: "gone" } });
  }
  return json(404, null);
});

function makeClient() {
  return new FeedbackOSClient({
    publishableKey: KEY,
    fetch: fetchMock as unknown as typeof fetch,
    storage: new MemoryStore(),
    autoFlush: false,
    liveNotifications: false,
  });
}

function setLive(client: FeedbackOSClient, live: boolean) {
  Object.defineProperty(client, "isLiveConnected", { get: () => live, configurable: true });
  client.events.emit("connection", { connected: live });
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

const count = (call: string) => calls.filter((c) => c === call).length;

beforeEach(() => {
  items = [item(A, { has_unread: true }), item(B, { has_unread: true })];
  threads = {
    [A]: { ...item(A), description: "desc", replies: [{ id: "r0", author: "developer", body: "Hi", created_at: "2026-11-20T11:00:00Z" }], events: [] },
    [B]: { ...item(B), description: "", replies: [], events: [] },
  };
  replyStatus = 201;
  replyGate = null;
  calls.length = 0;
  fetchMock.mockClear();
  setVisibility("visible");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ThreadsController", () => {
  it("loads my items and the unread count", async () => {
    const t = makeClient().createThreadsController();
    const p = t.loadMyItems();
    expect(t.getState().itemsStatus).toBe("loading");
    await p;
    expect(t.getState()).toMatchObject({ itemsStatus: "ready", unreadCount: 2 });
    expect(t.getState().items.map((i) => i.id)).toEqual([A, B]);
  });

  it("clears unread optimistically when a thread opens, then marks it read", async () => {
    const t = makeClient().createThreadsController();
    await t.loadMyItems();
    const p = t.openThread(A);
    expect(t.getState().items[0]!.has_unread).toBe(false);
    expect(t.getState().unreadCount).toBe(1);
    expect(t.getState().threadStatus).toBe("loading");
    await p;
    expect(t.getState().thread!.replies).toHaveLength(1);
    expect(count(`POST /me/items/${A}/read`)).toBe(1);
    expect(t.getState().unreadCount).toBe(1); // server value after read
  });

  it("keeps the latest thread when two are opened quickly", async () => {
    const t = makeClient().createThreadsController();
    const a = t.openThread(A);
    const b = t.openThread(B);
    await Promise.all([a, b]);
    expect(t.getState().threadId).toBe(B);
    expect(t.getState().thread!.id).toBe(B);
  });

  it("reports a missing thread as an error", async () => {
    const t = makeClient().createThreadsController();
    await t.openThread("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(t.getState().threadStatus).toBe("error");
    expect(t.getState().error!.code).toBe("not_found");
  });

  it("appends a sent reply and ignores a second send while one is in flight", async () => {
    const t = makeClient().createThreadsController();
    await t.openThread(A);
    let release!: () => void;
    replyGate = new Promise((r) => (release = r));
    const first = t.sendReply("Thanks!");
    expect(t.getState().isSendingReply).toBe(true);
    expect(await t.sendReply("again")).toBeNull();
    release();
    const reply = await first;
    expect(reply!.body).toBe("Thanks!");
    expect(count(`POST /me/items/${A}/replies`)).toBe(1);
    expect(t.getState().thread!.replies.map((r) => r.body)).toEqual(["Hi", "Thanks!"]);
    expect(t.getState().isSendingReply).toBe(false);
  });

  it("keeps state and exposes the error when a reply fails", async () => {
    const t = makeClient().createThreadsController();
    await t.openThread(A);
    replyStatus = 400;
    expect(await t.sendReply("Thanks!")).toBeNull();
    expect(t.getState()).toMatchObject({ isSendingReply: false });
    expect(t.getState().error!.code).toBe("invalid_request");
    expect(t.getState().thread!.replies).toHaveLength(1);
  });

  it("polls a watched thread only while offline and visible", async () => {
    vi.useFakeTimers();
    const client = makeClient();
    const t = client.createThreadsController();
    await t.openThread(A);
    t.watch(A, { pollingIntervalMs: 1000 });
    expect(t.isPolling).toBe(true);
    const before = count(`GET /me/items/${A}`);
    await vi.advanceTimersByTimeAsync(2000);
    expect(count(`GET /me/items/${A}`)).toBe(before + 2);

    // Live connection: stop polling, catch up once.
    setLive(client, true);
    expect(t.isPolling).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(count(`GET /me/items/${A}`)).toBe(before + 3);
    await vi.advanceTimersByTimeAsync(5000);
    expect(count(`GET /me/items/${A}`)).toBe(before + 3);

    // Offline again, then hidden: polling pauses while hidden.
    setLive(client, false);
    expect(t.isPolling).toBe(true);
    setVisibility("hidden");
    expect(t.isPolling).toBe(false);
    setVisibility("visible");
    expect(t.isPolling).toBe(true);

    t.unwatch();
    expect(t.isPolling).toBe(false);
  });

  it("refreshes the watched thread and the list on live events", async () => {
    const client = makeClient();
    const t = client.createThreadsController();
    await t.loadMyItems();
    await t.openThread(A);
    t.watch(A);
    calls.length = 0;
    threads[A] = { ...threads[A]!, replies: [...threads[A]!.replies, { id: "r9", author: "developer", body: "Fixed", created_at: "2026-11-22T10:00:00Z" }] };
    client.events.emit("reply", { itemId: A, replyId: "r9", authorName: null, preview: "Fixed", createdAt: "" });
    await vi.waitFor(() => expect(t.getState().thread!.replies.at(-1)!.body).toBe("Fixed"));
    await vi.waitFor(() => expect(count(`POST /me/items/${A}/read`)).toBe(1));
    expect(count("GET /me/items")).toBe(1);

    // An event for another thread only refreshes the list.
    calls.length = 0;
    client.events.emit("statusChanged", { itemId: B, fromStatus: "open", toStatus: "planned", createdAt: "" });
    await vi.waitFor(() => expect(count("GET /me/items")).toBe(1));
    expect(count(`GET /me/items/${A}`)).toBe(0);
    t.dispose();
  });

  it("refreshes the open thread when a fix becomes available", async () => {
    const client = makeClient();
    const threads = client.createThreadsController();
    await threads.openThread(A);
    threads.watch(A);
    const getThread = vi.spyOn(client, "getThread");
    client.events.emit("fixAvailable", { itemId: A, version: "2.4.1", createdAt: "" });
    await vi.waitFor(() => expect(getThread).toHaveBeenCalledWith(A));
    threads.dispose();
  });

  it("refreshes the list when a new request is submitted", async () => {
    const client = makeClient();
    const t = client.createThreadsController();
    await t.loadMyItems();
    calls.length = 0;
    client.events.emit("submitted", { clientSubmissionId: "x", item: {} as never });
    await vi.waitFor(() => expect(count("GET /me/items")).toBe(1));
  });

  it("follows the client's unread count", async () => {
    const client = makeClient();
    const t = client.createThreadsController();
    client.events.emit("unreadCount", { count: 5 });
    expect(t.getState().unreadCount).toBe(5);
  });

  it("stops everything on dispose", async () => {
    vi.useFakeTimers();
    const client = makeClient();
    const t = client.createThreadsController();
    await t.openThread(A);
    t.watch(A, { pollingIntervalMs: 1000 });
    const listener = vi.fn();
    t.subscribe(listener);
    t.dispose();
    expect(t.isPolling).toBe(false);
    client.events.emit("unreadCount", { count: 9 });
    client.events.emit("reply", { itemId: A, replyId: "r", authorName: null, preview: "", createdAt: "" });
    await vi.advanceTimersByTimeAsync(3000);
    expect(listener).not.toHaveBeenCalled();
    expect(t.getState().unreadCount).not.toBe(9);
  });
});
