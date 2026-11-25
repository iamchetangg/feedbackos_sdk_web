import { errorFromResponse, NetworkError, ServerError } from "./errors";

export const DEFAULT_API_URL = "https://api.feedbackos.dev";
export const DEFAULT_TIMEOUT_MS = 15_000;

export interface HttpClientOptions {
  publishableKey: string;
  apiUrl?: string;
  timeoutMs?: number;
  /** Returns the persistent device id sent as `X-FeedbackOS-Device`. */
  getDeviceId: () => string;
  fetch?: typeof fetch;
}

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Skip the key/device headers (only `GET /config/:key`). */
  anonymous?: boolean;
}

export class HttpClient {
  readonly apiUrl: string;
  private readonly key: string;
  private readonly timeoutMs: number;
  private readonly getDeviceId: () => string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: HttpClientOptions) {
    this.key = opts.publishableKey;
    this.apiUrl = (opts.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.getDeviceId = opts.getDeviceId;
    // Bind so a bare `fetch` reference keeps its `this` (required by browsers).
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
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

    const headers: Record<string, string> = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (!opts.anonymous) {
      headers["X-FeedbackOS-Key"] = this.key;
      headers["X-FeedbackOS-Device"] = this.getDeviceId();
    }

    const res = await this.send(url.toString(), {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });

    if (res.status === 204) return undefined as T;
    const data = await readJson(res);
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
      return await this.fetchImpl(url, { ...init, signal: controller?.signal });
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

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
