import { describe, expect, it, vi } from "vitest";
import { HttpClient } from "../src/core/http";
import {
  AuthenticationError,
  NetworkError,
  RateLimitError,
  ServerError,
  StorageError,
  SubscriptionError,
  ValidationError,
  isRetryable,
} from "../src/core/errors";
import { caught, json } from "./helpers";

const KEY = "fos_pk_test12345";

function client(fetchImpl: typeof fetch, timeoutMs?: number) {
  return new HttpClient({ publishableKey: KEY, getDeviceId: () => "dev-1", fetch: fetchImpl, timeoutMs });
}

describe("HttpClient", () => {
  it("sends key and device headers and the JSON body", async () => {
    const f = vi.fn(async () => json(201, { id: "x" }));
    const res = await client(f).post("/feedback", { a: 1 });
    expect(res).toEqual({ id: "x" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.feedbackos.dev/v1/sdk/feedback");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "X-FeedbackOS-Key": KEY,
      "X-FeedbackOS-Device": "dev-1",
      "Content-Type": "application/json",
    });
    expect(init.body).toBe('{"a":1}');
  });

  it("omits auth headers for anonymous requests and builds the query", async () => {
    const f = vi.fn(async () => json(200, {}));
    await client(f).get("/board", { query: { sort: "top", cursor: undefined, limit: 10 }, anonymous: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.feedbackos.dev/v1/sdk/board?sort=top&limit=10");
    expect(init.headers).not.toHaveProperty("X-FeedbackOS-Key");
  });

  it("returns undefined for 204", async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    await expect(client(f).post("/identify", {})).resolves.toBeUndefined();
  });

  it.each([
    [401, "invalid_key", AuthenticationError],
    [402, "subscription_required", SubscriptionError],
    [400, "invalid_request", ValidationError],
    [413, "storage_limit_reached", StorageError],
    [500, "internal_error", ServerError],
  ])("maps %i %s to the typed error", async (status, code, Type) => {
    const f = vi.fn(async () => json(status, { error: { code, message: "nope" } }));
    const err = await caught(client(f).get("/ping"));
    expect(err).toBeInstanceOf(Type);
    expect(err.code).toBe(code);
    expect(err.status).toBe(status);
    expect(err.message).toBe("nope");
  });

  it("reads Retry-After on 429", async () => {
    const f = vi.fn(async () => json(429, { error: { code: "rate_limited", message: "slow" } }, { "Retry-After": "12" }));
    const err = await caught(client(f).post("/feedback", {}));
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(12);
    expect(isRetryable(err)).toBe(true);
  });

  it("falls back to status when the body is not JSON", async () => {
    const f = vi.fn(async () => new Response("<html>", { status: 502 }));
    const err = await caught(client(f).get("/ping"));
    expect(err).toBeInstanceOf(ServerError);
    expect(err.code).toBe("http_502");
  });

  it("wraps fetch failures in NetworkError", async () => {
    const f = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const err = await caught(client(f).get("/ping"));
    expect(err).toBeInstanceOf(NetworkError);
    expect(isRetryable(err)).toBe(true);
  });

  it("times out", async () => {
    const f = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    ) as unknown as typeof fetch;
    const err = await caught(client(f, 10).get("/ping"));
    expect(err).toBeInstanceOf(NetworkError);
    expect(err.code).toBe("timeout");
  });

  it("putBinary drops Content-Length and sends no FeedbackOS headers", async () => {
    const f = vi.fn(async () => new Response(null, { status: 200 }));
    await client(f).putBinary("https://r2.example/x", new Blob(["abc"]), {
      "Content-Type": "image/jpeg",
      "Content-Length": "3",
    });
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("PUT");
    expect(init.headers).toEqual({ "Content-Type": "image/jpeg" });
  });
});

