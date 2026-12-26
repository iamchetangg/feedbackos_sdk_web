// Live notifications over GET /v1/sdk/me/stream (backend: src/realtime/).
// Behaviour mirrors the Flutter SDK's realtime_client.dart.

export interface ReplyReceivedEvent {
  itemId: string;
  replyId: string;
  authorName: string | null;
  preview: string;
  createdAt: string;
}

export interface StatusChangedEvent {
  itemId: string;
  fromStatus: string | null;
  toStatus: string;
  /** Shipped with a known version: whether this person's app has it yet. */
  fix?: { state: "ready" | "available"; version: string | null };
  createdAt: string;
}

/** The app version this person runs now has a fix they were waiting for. */
export interface FixAvailableEvent {
  itemId: string;
  /** Null on the web. */
  version: string | null;
  createdAt: string;
}

export type RealtimeEvent =
  | ({ type: "reply" } & ReplyReceivedEvent)
  | ({ type: "statusChanged" } & StatusChangedEvent)
  | ({ type: "fixAvailable" } & FixAvailableEvent);

function parseFix(raw: unknown): StatusChangedEvent["fix"] {
  if (!raw || typeof raw !== "object") return undefined;
  const { state, version } = raw as Record<string, unknown>;
  if (state !== "ready" && state !== "available") return undefined;
  return { state, version: typeof version === "string" ? version : null };
}

/** Parses one text frame. Returns null for `hello`/`pong`, unknown types and bad JSON. Never throws. */
export function parseFrame(frame: unknown): RealtimeEvent | null {
  if (typeof frame !== "string") return null;
  const text = frame.trim();
  if (!text.startsWith("{")) return null;
  let d: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") return null;
    d = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const itemId = d.item_id;
  const createdAt = typeof d.created_at === "string" ? d.created_at : new Date().toISOString();
  if (typeof itemId !== "string") return null;

  if (d.type === "reply.created") {
    if (typeof d.reply_id !== "string") return null;
    return {
      type: "reply",
      itemId,
      replyId: d.reply_id,
      authorName: typeof d.author_name === "string" && d.author_name ? d.author_name : null,
      preview: typeof d.preview === "string" ? d.preview : "",
      createdAt,
    };
  }
  if (d.type === "item.status_changed") {
    if (typeof d.to_status !== "string") return null;
    const fix = parseFix(d.fix);
    return {
      type: "statusChanged",
      itemId,
      fromStatus: typeof d.from_status === "string" ? d.from_status : null,
      toStatus: d.to_status,
      ...(fix ? { fix } : {}),
      createdAt,
    };
  }
  if (d.type === "item.fix_available") {
    return { type: "fixAvailable", itemId, version: typeof d.version === "string" ? d.version : null, createdAt };
  }
  return null;
}

/** "Equal jitter" backoff: half fixed, half random, capped. attempt 0 → 0.5–1s. */
export function realtimeBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * 2 ** Math.min(30, Math.max(0, attempt)));
  const half = Math.floor(base / 2);
  return Math.min(MAX_BACKOFF_MS, base - half + Math.floor(random() * (half + 1)));
}

const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 5 * 60_000;
export const PING_INTERVAL_MS = 45_000;
const STABLE_MS = 60_000;
const CONNECT_TIMEOUT_MS = 20_000;
const MAX_UNANSWERED_PINGS = 2;
/** Keep the socket this long after the tab is hidden, so quick tab switches don't reconnect. */
export const HIDDEN_GRACE_MS = 30_000;

type SocketLike = Pick<WebSocket, "send" | "close" | "readyState"> & {
  onopen: ((ev: Event) => unknown) | null;
  onmessage: ((ev: MessageEvent) => unknown) | null;
  onclose: ((ev: CloseEvent) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
};

export type WebSocketFactory = (url: string) => SocketLike;

export interface RealtimeClientOptions {
  /**
   * Returns the wss:// URL to open, called again for every connection attempt. May be async
   * (the client fetches a single-use ticket here); a rejection backs off like a failed connect.
   */
  url: () => string | Promise<string>;
  onEvent: (event: RealtimeEvent) => void;
  onOpen?: () => void;
  onConnectionChange?: (connected: boolean) => void;
  log?: (...args: unknown[]) => void;
  createSocket?: WebSocketFactory;
  random?: () => number;
  /** Follow `document.visibilityState` (default true in browsers). */
  trackVisibility?: boolean;
}

/**
 * Keeps one WebSocket open while started and the page is visible, with pings,
 * stale-connection detection and jittered exponential reconnects.
 */
export class RealtimeClient {
  private socket: SocketLike | null = null;
  private generation = 0;
  private running = false;
  private attempt = 0;
  private unansweredPings = 0;
  private connectedFlag = false;
  /** True while an async `url()` is pending, so lifecycle events don't start a second attempt. */
  private resolving = false;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private connectTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private hiddenTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly createSocket: WebSocketFactory;
  private readonly random: () => number;
  private readonly detach: Array<() => void> = [];
  /** Last scheduled reconnect delay (for tests and debugging). */
  lastDelayMs: number | null = null;

  constructor(private readonly o: RealtimeClientOptions) {
    this.createSocket = o.createSocket ?? ((url) => new WebSocket(url) as SocketLike);
    this.random = o.random ?? (() => Math.random());
  }

  get connected(): boolean {
    return this.connectedFlag;
  }

  get started(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    this.listen();
    if (!this.isHidden()) this.connect();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    for (const fn of this.detach.splice(0)) fn();
    clearTimeout(this.hiddenTimer);
    this.teardownSocket();
  }

  /** Drop the current socket and reconnect now (e.g. after the identity changed). */
  restart(): void {
    if (!this.running) return;
    this.attempt = 0;
    this.teardownSocket();
    if (!this.isHidden()) this.connect();
  }

  // ── Connection ─────────────────────────────────────────────────────────

  private connect(): void {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    const gen = ++this.generation;
    let url: string | Promise<string>;
    try {
      url = this.o.url();
    } catch (err) {
      this.failAttempt("realtime: could not build stream URL", err);
      return;
    }
    if (typeof url === "string") {
      this.open(gen, url);
      return;
    }
    this.resolving = true;
    url.then(
      (u) => {
        if (!this.isCurrent(gen)) return;
        this.resolving = false;
        this.open(gen, u);
      },
      (err) => {
        if (!this.isCurrent(gen)) return;
        this.resolving = false;
        this.failAttempt("realtime: could not get a stream ticket", err);
      },
    );
  }

  private failAttempt(message: string, err: unknown): void {
    this.o.log?.(message, err);
    if (this.running && !this.isHidden()) this.scheduleReconnect(this.nextBackoff());
  }

  private open(gen: number, url: string): void {
    let socket: SocketLike;
    try {
      socket = this.createSocket(url);
    } catch (err) {
      this.failAttempt("realtime: could not open socket", err);
      return;
    }
    this.socket = socket;
    this.connectTimer = setTimeout(() => {
      if (this.isCurrent(gen) && !this.connectedFlag) {
        this.o.log?.("realtime: connect timed out");
        this.onClosed(gen);
      }
    }, CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      if (!this.isCurrent(gen)) return;
      clearTimeout(this.connectTimer);
      this.unansweredPings = 0;
      this.setConnected(true);
      this.pingTimer = setInterval(() => this.ping(gen), PING_INTERVAL_MS);
      this.stableTimer = setTimeout(() => (this.attempt = 0), STABLE_MS);
      this.o.log?.("realtime: connected");
      this.o.onOpen?.();
    };
    socket.onmessage = (ev) => {
      if (!this.isCurrent(gen)) return;
      this.unansweredPings = 0;
      const event = parseFrame(ev.data);
      if (event) this.o.onEvent(event);
    };
    // Browsers hide the handshake status (401/503 look like 1006), so every
    // failure just backs off; the config's realtime flag gates disabled apps.
    socket.onclose = (ev) => {
      if (this.isCurrent(gen)) {
        this.o.log?.("realtime: closed", ev.code);
        this.onClosed(gen);
      }
    };
    socket.onerror = () => {
      /* onclose follows */
    };
  }

  private ping(gen: number): void {
    if (!this.isCurrent(gen)) return;
    if (this.unansweredPings >= MAX_UNANSWERED_PINGS) {
      this.o.log?.("realtime: no response to pings, recycling connection");
      this.onClosed(gen);
      return;
    }
    this.unansweredPings++;
    try {
      this.socket?.send("ping");
    } catch {
      /* onclose will handle it */
    }
  }

  private onClosed(gen: number): void {
    if (!this.isCurrent(gen)) return;
    this.teardownSocket();
    if (this.running && !this.isHidden()) this.scheduleReconnect(this.nextBackoff());
  }

  private nextBackoff(): number {
    return realtimeBackoffMs(this.attempt++, this.random);
  }

  private scheduleReconnect(delay: number): void {
    clearTimeout(this.reconnectTimer);
    this.lastDelayMs = delay;
    this.o.log?.(`realtime: reconnecting in ${delay}ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (this.running && !this.isHidden()) this.connect();
    }, delay);
  }

  private teardownSocket(): void {
    this.generation++;
    this.resolving = false;
    clearInterval(this.pingTimer);
    clearTimeout(this.connectTimer);
    clearTimeout(this.stableTimer);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    const s = this.socket;
    this.socket = null;
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      try {
        s.close(1000, "client closing");
      } catch {
        /* already closed */
      }
    }
    this.setConnected(false);
  }

  private setConnected(v: boolean): void {
    if (this.connectedFlag === v) return;
    this.connectedFlag = v;
    this.o.onConnectionChange?.(v);
  }

  private isCurrent(gen: number): boolean {
    return this.running && gen === this.generation;
  }

  // ── Page lifecycle ─────────────────────────────────────────────────────

  private isHidden(): boolean {
    return this.o.trackVisibility !== false && typeof document !== "undefined" && document.visibilityState === "hidden";
  }

  private listen(): void {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      if (this.running && !this.socket && !this.resolving && !this.isHidden()) {
        this.attempt = 0;
        this.connect();
      }
    };
    window.addEventListener("online", onOnline);
    this.detach.push(() => window.removeEventListener("online", onOnline));

    if (this.o.trackVisibility === false || typeof document === "undefined") return;
    const onVisibility = () => {
      if (!this.running) return;
      if (document.visibilityState === "hidden") {
        clearTimeout(this.hiddenTimer);
        this.hiddenTimer = setTimeout(() => {
          if (this.isHidden()) {
            this.o.log?.("realtime: page hidden, closing");
            this.teardownSocket();
          }
        }, HIDDEN_GRACE_MS);
      } else {
        clearTimeout(this.hiddenTimer);
        if (!this.socket && !this.resolving) {
          this.attempt = 0;
          this.connect();
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    this.detach.push(() => document.removeEventListener("visibilitychange", onVisibility));
  }
}

/**
 * https://api.example → wss://api.example/v1/sdk/me/stream?ticket=…
 * Only the single-use ticket goes in the URL, never the key or device id: URLs end up in logs.
 */
export function streamUrl(apiUrl: string, ticket: string): string {
  const url = new URL(`${apiUrl.replace(/\/+$/, "")}/v1/sdk/me/stream`);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  url.searchParams.set("ticket", ticket);
  return url.toString();
}
