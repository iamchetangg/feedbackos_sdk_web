import { errorFromResponse, NetworkError, ServerError, ValidationError } from "./errors";
import type { AuthProvider } from "./session";

export const DEFAULT_API_URL = "https://api.feedbackos.dev";
export const DEFAULT_TIMEOUT_MS = 15_000;

export interface HttpClientOptions {
  publishableKey: string;
  apiUrl?: string;
  timeoutMs?: number;
  /** Returns the persistent device id sent as `X-FeedbackOS-Device`. */
  getDeviceId: () => string;
  /** Sent on every request that carries the key (the app version headers). */
  appHeaders?: Record<string, string>;
  fetch?: typeof fetch;
}

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Skip the key and auth headers (only `GET /config/:key`). */
  anonymous?: boolean;
  /** Send the key but no auth headers (only `POST /session`, which sends its own). */
  keyOnly?: boolean;
  headers?: Record<string, string>;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Throws unless the API URL is https (plain http is only allowed for loopback development). */
export function assertSecureApiUrl(apiUrl: string): void {
  let u: URL;
  try {
    u = new URL(apiUrl);
  } catch {
    throw new ValidationError(`FeedbackOS: apiUrl is not a valid URL: ${apiUrl}`, { code: "insecure_api_url" });
  }
  if (u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname))) return;
  throw new ValidationError("FeedbackOS: apiUrl must use https:// (http:// is only allowed for localhost)", {
    code: "insecure_api_url",
  });
}

export class HttpClient {
  readonly apiUrl: string;
  private readonly key: string;
  private readonly timeoutMs: number;
  private readonly getDeviceId: () => string;
  private readonly fetchImpl: typeof fetch;
  private readonly appHeaders: Record<string, string>;
  private auth: AuthProvider;

  constructor(opts: HttpClientOptions) {
    this.key = opts.publishableKey;
    this.apiUrl = (opts.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
    assertSecureApiUrl(this.apiUrl);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.getDeviceId = opts.getDeviceId;
    this.appHeaders = opts.appHeaders ?? {};
    // Bind so a bare `fetch` reference keeps its `this` (required by browsers).
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    // Until a session manager is attached, authenticate with the device id (legacy).
    this.auth = {
      headers: async () => ({ "X-FeedbackOS-Device": this.getDeviceId() }),
      onAuthError: async () => false,
    };
  }

  /** Use device sessions (or any other auth) for requests that aren't anonymous. */
  setAuth(auth: AuthProvider): void {
    this.auth = auth;
  }

  get<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    return this.request<T>("GET", path, opts);
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("POST", path, { body });
  }

  delete<T>(path: string): Promise<T> {
    return this.request<T>("DELETE", path);
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = new URL(`${this.apiUrl}/v1/sdk${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }

    const authed = !opts.anonymous && !opts.keyOnly;
    const attempt = async () => {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (opts.body !== undefined) headers["Content-Type"] = "application/json";
      if (!opts.anonymous) Object.assign(headers, { "X-FeedbackOS-Key": this.key }, this.appHeaders);
      if (authed) Object.assign(headers, await this.auth.headers());
      Object.assign(headers, opts.headers);
      return this.send(url.toString(), {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    };

    let res = await attempt();
    let data = res.status === 204 ? null : await readJson(res);
    if (res.status === 401 && authed && (await this.auth.onAuthError(errorCode(data)))) {
      res = await attempt(); // once, with a fresh session
      data = res.status === 204 ? null : await readJson(res);
    }
    if (res.status === 204) return undefined as T;
    if (!res.ok) throw errorFromResponse(res.status, data, res.headers.get("Retry-After"));
    return data as T;
  }

  /** PUT raw bytes to a presigned storage URL. No FeedbackOS headers are sent. */
  async putBinary(url: string, body: Blob, headers: Record<string, string>): Promise<void> {
    // Browsers set Content-Length from the Blob themselves and refuse to let JS set it.
    const safeHeaders = Object.fromEntries(
      Object.entries(headers).filter(([k]) => k.toLowerCase() !== "content-length"),
    );
    const res = await this.send(url, { method: "PUT", headers: safeHeaders, body }, 60_000);
    if (!res.ok) {
      throw new ServerError(`Screenshot upload failed with status ${res.status}`, {
        code: "upload_failed",
        status: res.status,
      });
    }
  }

  private async send(url: string, init: RequestInit, timeoutMs = this.timeoutMs): Promise<Response> {
    const controller = typeof AbortController === "function" ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      // No cookies, no referrer, no HTTP cache: responses are per device and the SDK never
      // relies on ambient credentials.
      return await this.fetchImpl(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        ...init,
        signal: controller?.signal,
      });
    } catch (err) {
      const timedOut = controller?.signal.aborted;
      throw new NetworkError(timedOut ? "Request timed out" : "Network request failed", {
        code: timedOut ? "timeout" : "network_error",
        details: err,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

function errorCode(body: unknown): string {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === "string" ? code : "";
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
