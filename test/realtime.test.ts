import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HIDDEN_GRACE_MS,
  PING_INTERVAL_MS,
  RealtimeClient,
  parseFrame,
  realtimeBackoffMs,
  streamUrl,
} from "../src/core/realtime";
import { FeedbackOSClient } from "../src";
import { MemoryStore } from "../src/core/storage";
import { json } from "./helpers";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onclose: ((ev: CloseEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  message(data: unknown) {
    this.onmessage?.({ data: typeof data === "string" ? data : JSON.stringify(data) } as MessageEvent);
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code } as CloseEvent);
  }
}
const factory = (url: string) => new FakeSocket(url);
const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

const cleanups: Array<() => void> = [];

beforeEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  FakeSocket.all = [];
  vi.useFakeTimers();
  setVisibility("visible");
});
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  vi.useRealTimers();
});

describe("parseFrame", () => {
  it("parses reply and status frames", () => {
    expect(
      parseFrame(
        JSON.stringify({ type: "reply.created", item_id: "i", reply_id: "r", author_name: "Ana", preview: "Hi", created_at: "t" }),
      ),
    ).toEqual({ type: "reply", itemId: "i", replyId: "r", authorName: "Ana", preview: "Hi", createdAt: "t" });
    expect(
      parseFrame(JSON.stringify({ type: "item.status_changed", item_id: "i", from_status: "open", to_status: "shipped", created_at: "t" })),
    ).toEqual({ type: "statusChanged", itemId: "i", fromStatus: "open", toStatus: "shipped", createdAt: "t" });
  });

  it("parses the fix on a status change, and fix_available", () => {
    const shipped = { type: "item.status_changed", item_id: "i", from_status: "open", to_status: "shipped", created_at: "t" };
    expect(parseFrame(JSON.stringify({ ...shipped, fix: { state: "ready", version: "2.4.1" } }))).toMatchObject({
      fix: { state: "ready", version: "2.4.1" },
    });
    expect(parseFrame(JSON.stringify({ ...shipped, fix: { state: "later" } }))).not.toHaveProperty("fix");
    expect(parseFrame(JSON.stringify({ type: "item.fix_available", item_id: "i", version: null, created_at: "t" }))).toEqual({
      type: "fixAvailable", itemId: "i", version: null, createdAt: "t",
    });
  });

  it("ignores control frames, unknown types and junk", () => {
    for (const f of ['{"type":"hello"}', "pong", '{"type":"future","item_id":"i"}', "{bad", 42, '{"type":"reply.created","item_id":"i"}']) {
      expect(parseFrame(f)).toBeNull();
    }
  });
});

describe("helpers", () => {
  it("builds the stream URL with only the ticket", () => {
    expect(streamUrl("https://api.feedbackos.dev/", "fos_st_abc")).toBe(
      "wss://api.feedbackos.dev/v1/sdk/me/stream?ticket=fos_st_abc",
    );
    expect(streamUrl("http://localhost:8787", "t")).toBe("ws://localhost:8787/v1/sdk/me/stream?ticket=t");
  });

  it("uses equal-jitter backoff capped at 5 minutes", () => {
    expect(realtimeBackoffMs(0, () => 0)).toBe(500);
    expect(realtimeBackoffMs(0, () => 0.999)).toBe(1000);
    expect(realtimeBackoffMs(3, () => 0)).toBe(4000);
    expect(realtimeBackoffMs(30, () => 0)).toBe(150_000);
    expect(realtimeBackoffMs(30, () => 0.999999)).toBe(300_000);
  });
});

describe("RealtimeClient", () => {
  function make() {
    const events: unknown[] = [];
    const states: boolean[] = [];
    const onOpen = vi.fn();
    const rt = new RealtimeClient({
      url: () => "wss://x/v1/sdk/me/stream",
      createSocket: factory,
      onEvent: (e) => events.push(e),
      onOpen,
      onConnectionChange: (c) => states.push(c),
      random: () => 0,
    });
    cleanups.push(() => rt.stop());
    return { rt, events, states, onOpen };
  }

  it("connects, delivers events and reports connection state", () => {
    const { rt, events, states, onOpen } = make();
    rt.start();
    expect(FakeSocket.all).toHaveLength(1);
    last().open();
    expect(rt.connected).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
    last().message({ type: "hello" });
    last().message({ type: "reply.created", item_id: "i", reply_id: "r", preview: "p", created_at: "t" });
    expect(events).toHaveLength(1);
    rt.stop();
    expect(states).toEqual([true, false]);
    expect(last().closed).toBe(true);
  });

  it("pings every 45s and recycles after two unanswered pings", () => {
    const { rt } = make();
    rt.start();
    const first = last();
    first.open();
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(first.sent).toEqual(["ping"]);
    first.message("pong");
    vi.advanceTimersByTime(PING_INTERVAL_MS * 2);
    expect(first.sent).toEqual(["ping", "ping", "ping"]);
    vi.advanceTimersByTime(PING_INTERVAL_MS); // third tick: two unanswered → recycle
    expect(first.closed).toBe(true);
    expect(rt.connected).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("reconnects with growing backoff and resets after a stable connection", () => {
    const { rt } = make();
    rt.start();
    last().drop();
    expect(rt.lastDelayMs).toBe(500);
    vi.advanceTimersByTime(500);
    last().drop();
    expect(rt.lastDelayMs).toBe(1000);
    vi.advanceTimersByTime(1000);
    last().drop();
    expect(rt.lastDelayMs).toBe(2000);
    vi.advanceTimersByTime(2000);
    last().open();
    vi.advanceTimersByTime(60_000);
    last().drop();
    expect(rt.lastDelayMs).toBe(500);
  });

  it("times out a hanging handshake", () => {
    const { rt } = make();
    rt.start();
    vi.advanceTimersByTime(20_000);
    expect(FakeSocket.all[0]!.closed).toBe(true);
    expect(rt.lastDelayMs).toBe(500);
  });

  it("closes after the page stays hidden and reconnects when visible", () => {
    const { rt } = make();
    rt.start();
    last().open();
    setVisibility("hidden");
    vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1);
    expect(rt.connected).toBe(true);
    vi.advanceTimersByTime(1);
    expect(rt.connected).toBe(false);
    expect(FakeSocket.all).toHaveLength(1);
    setVisibility("visible");
    expect(FakeSocket.all).toHaveLength(2);
    rt.stop();
  });

  it("does not connect while hidden", () => {
    setVisibility("hidden");
    const { rt } = make();
    rt.start();
    expect(FakeSocket.all).toHaveLength(0);
    setVisibility("visible");
    expect(FakeSocket.all).toHaveLength(1);
    rt.stop();
  });

  it("restart() drops the socket and connects again", () => {
    const { rt } = make();
    rt.start();
    last().open();
    rt.restart();
    expect(FakeSocket.all[0]!.closed).toBe(true);
    expect(FakeSocket.all).toHaveLength(2);
    rt.stop();
  });
});

describe("FeedbackOSClient live notifications", () => {
  const KEY = "fos_pk_test12345";
  function config(realtime?: { enabled: boolean }) {
    return {
      app_id: "a",
      config_version: 1,
      enabled: true,
      branding: false,
      board: { enabled: true },
      roadmap: { enabled: true },
      ...(realtime ? { realtime } : {}),
      categories: [],
      statuses: [],
      limits: { max_screenshots: 3, max_screenshot_bytes: 5_242_880, screenshot_types: ["image/png"] },
    };
  }

  function make(realtime?: { enabled: boolean }, extra: Record<string, unknown> = {}) {
    let unread = 0;
    let tickets = 0;
    let ticketStatus = 201;
    const ticketHeaders: Array<Record<string, string>> = [];
    const f = vi.fn(async (input: string, init?: RequestInit) => {
      const p = new URL(input).pathname;
      if (p.startsWith("/v1/sdk/config/")) return json(200, config(realtime));
      if (p === "/v1/sdk/me/stream-ticket" && init?.method === "POST") {
        ticketHeaders.push(init.headers as Record<string, string>);
        if (ticketStatus !== 201) return json(ticketStatus, { error: { code: "unavailable", message: "x" } });
        return json(201, { ticket: `fos_st_${++tickets}`, expires_at: "t" });
      }
      if (p === "/v1/sdk/me/unread") return json(200, { count: unread });
      if (p === "/v1/sdk/identify") return new Response(null, { status: 204 });
      return json(404, null);
    });
    const client = new FeedbackOSClient({
      publishableKey: KEY,
      apiUrl: "https://api.test",
      fetch: f as unknown as typeof fetch,
      storage: new MemoryStore(),
      autoFlush: false,
      createWebSocket: factory,
      ...extra,
    });
    cleanups.push(() => client.dispose());
    return {
      client,
      f,
      ticketHeaders,
      setUnread: (n: number) => (unread = n),
      failTickets: (status: number) => (ticketStatus = status),
    };
  }

  const settle = async () => {
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
  };

  it("does not connect unless the app enables realtime", async () => {
    make().client.start();
    make({ enabled: false }).client.start();
    make({ enabled: true }, { liveNotifications: false }).client.start();
    await settle();
    expect(FakeSocket.all).toHaveLength(0);
  });

  it("connects with a fresh ticket in the URL and emits events and unread counts", async () => {
    const { client, setUnread } = make({ enabled: true });
    const replies: unknown[] = [];
    const counts: number[] = [];
    const conn: boolean[] = [];
    client.events.on("reply", (e) => replies.push(e));
    client.events.on("unreadCount", (e) => counts.push(e.count));
    client.events.on("connection", (e) => conn.push(e.connected));
    client.start();
    await settle();

    expect(last().url).toBe("wss://api.test/v1/sdk/me/stream?ticket=fos_st_1");
    expect(last().url).not.toContain(KEY);
    expect(last().url).not.toContain(client.getDeviceId());
    last().open();
    await settle();
    expect(client.isLiveConnected).toBe(true);
    expect(conn).toEqual([true]);
    expect(counts).toEqual([0]); // reconciled on connect

    setUnread(1);
    last().message({ type: "reply.created", item_id: "i", reply_id: "r", author_name: null, preview: "On it", created_at: "t" });
    last().message({ type: "reply.created", item_id: "i", reply_id: "r2", author_name: null, preview: "Done", created_at: "t" });
    expect(replies).toEqual([
      { itemId: "i", replyId: "r", authorName: null, preview: "On it", createdAt: "t" },
      { itemId: "i", replyId: "r2", authorName: null, preview: "Done", createdAt: "t" },
    ]);
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(counts).toEqual([0, 1]); // one debounced refresh
    expect(client.unreadCount).toBe(1);

    client.dispose();
    expect(last().closed).toBe(true);
  });

  it("reconnects after identify", async () => {
    const { client } = make({ enabled: true });
    client.start();
    await settle();
    last().open();
    await client.identify("user_1");
    await settle(); // the reconnect fetches a new ticket first
    expect(FakeSocket.all).toHaveLength(2);
    expect(FakeSocket.all[0]!.closed).toBe(true);
    client.dispose();
  });

  it("sends key and device as headers when fetching the ticket", async () => {
    const { client, ticketHeaders } = make({ enabled: true });
    client.start();
    await settle();
    expect(ticketHeaders).toHaveLength(1);
    expect(ticketHeaders[0]).toMatchObject({
      "X-FeedbackOS-Key": KEY,
      "X-FeedbackOS-Device": client.getDeviceId(),
    });
    client.dispose();
  });

  it("uses a new ticket for every reconnect", async () => {
    const { client } = make({ enabled: true });
    client.start();
    await settle();
    last().open();
    last().drop();
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(FakeSocket.all.map((s) => new URL(s.url).searchParams.get("ticket"))).toEqual([
      "fos_st_1",
      "fos_st_2",
    ]);
    client.dispose();
  });

  it("backs off when the ticket request fails, then connects", async () => {
    const { client, f, failTickets } = make({ enabled: true });
    failTickets(503);
    client.start();
    await settle();
    expect(FakeSocket.all).toHaveLength(0);
    const ticketCalls = () => f.mock.calls.filter(([u]) => String(u).endsWith("/me/stream-ticket")).length;
    expect(ticketCalls()).toBe(1);
    failTickets(201);
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(ticketCalls()).toBe(2);
    expect(FakeSocket.all).toHaveLength(1);
    client.dispose();
  });

  it("doesn't start a second attempt while a ticket is being fetched", async () => {
    let release!: (r: Response) => void;
    const { client, f } = make({ enabled: true });
    const original = f.getMockImplementation()!;
    f.mockImplementation(async (input: string, init?: RequestInit) =>
      String(input).endsWith("/me/stream-ticket")
        ? new Promise<Response>((r) => (release = r))
        : original(input, init),
    );
    client.start();
    await settle();
    window.dispatchEvent(new Event("online"));
    setVisibility("visible");
    await settle();
    release(json(201, { ticket: "fos_st_only", expires_at: "t" }));
    await settle();
    expect(FakeSocket.all.map((s) => s.url)).toEqual(["wss://api.test/v1/sdk/me/stream?ticket=fos_st_only"]);
    client.dispose();
  });
});
