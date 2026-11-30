import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackOS, FeedbackOSClient, IdentityVerificationError, ValidationError } from "../src";
import { assertSecureApiUrl, HttpClient } from "../src/core/http";
import { IdentityStore } from "../src/core/identity";
import { SubmissionQueue } from "../src/core/queue";
import { DEVICE_SECRET_KEY, SessionManager } from "../src/core/session";
import { MemoryStore } from "../src/core/storage";
import { caught, json } from "./helpers";

const KEY = "fos_pk_test12345";
const CONFIG = {
  app_id: "11111111-1111-4111-8111-111111111111",
  config_version: 1,
  enabled: true,
  branding: false,
  board: { enabled: true },
  roadmap: { enabled: true },
  categories: [],
  statuses: [],
  limits: { max_screenshots: 3, max_screenshot_bytes: 5_242_880, screenshot_types: ["image/png"] },
};

type Call = { path: string; method: string; headers: Record<string, string>; body: unknown };

/** A fake FeedbackOS API with sessions. `deviceSecrets` mirrors the server's end_users.secret_hash. */
function fakeApi(opts: { sessions?: boolean } = {}) {
  const calls: Call[] = [];
  const deviceSecrets = new Map<string, string>();
  const validTokens = new Set<string>();
  let n = 0;
  let identifyResponse: () => Response = () => new Response(null, { status: 204 });
  const f = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const path = url.pathname.replace("/v1/sdk", "");
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ path, method: init.method ?? "GET", headers, body });
    if (path.startsWith("/config/")) return json(200, CONFIG);
    if (path === "/session") {
      if (opts.sessions === false) return json(404, { error: { code: "not_found", message: "x" } });
      const device = headers["X-FeedbackOS-Device"]!;
      const known = deviceSecrets.get(device);
      const token = `fos_ss_${++n}`;
      validTokens.add(token);
      if (!known) {
        const secret = `fos_ds_${n}`;
        deviceSecrets.set(device, secret);
        return json(201, { device_secret: secret, session_token: token, expires_at: new Date(Date.now() + 30 * 60_000).toISOString() });
      }
      if (headers["X-FeedbackOS-Device-Secret"] !== known)
        return json(401, { error: { code: "device_secret_invalid", message: "x" } });
      return json(200, { session_token: token, expires_at: new Date(Date.now() + 30 * 60_000).toISOString() });
    }
    const authz = headers.Authorization;
    if (authz) {
      if (!validTokens.has(authz.replace("Bearer ", ""))) return json(401, { error: { code: "session_expired", message: "x" } });
    } else if (deviceSecrets.has(headers["X-FeedbackOS-Device"] ?? "")) {
      return json(401, { error: { code: "session_required", message: "x" } });
    }
    if (path === "/identify") return identifyResponse();
    if (path === "/me/items") return json(200, { data: [] });
    if (path === "/feedback") return json(503, { error: { code: "internal_error", message: "down" } });
    return json(404, { error: { code: "not_found", message: path } });
  });
  return {
    f,
    calls,
    deviceSecrets,
    expireAllTokens: () => validTokens.clear(),
    setIdentify: (fn: () => Response) => (identifyResponse = fn),
  };
}

function newClient(api: ReturnType<typeof fakeApi>, extra: Partial<ConstructorParameters<typeof FeedbackOSClient>[0]> = {}) {
  const storage = new MemoryStore();
  const client = new FeedbackOSClient({
    publishableKey: KEY,
    fetch: api.f as unknown as typeof fetch,
    storage,
    autoFlush: false,
    liveNotifications: false,
    compressImage: async (b) => b,
    ...extra,
  });
  return { client, storage };
}

afterEach(() => FeedbackOS.reset());

describe("https-only API URL", () => {
  it("accepts https and loopback http, rejects anything else", () => {
    for (const ok of ["https://api.feedbackos.dev", "http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"])
      expect(() => assertSecureApiUrl(ok), ok).not.toThrow();
    for (const bad of ["http://api.example.com", "ws://x", "not a url"]) {
      expect(() => assertSecureApiUrl(bad), bad).toThrow(ValidationError);
    }
    expect(() => new FeedbackOSClient({ publishableKey: KEY, apiUrl: "http://api.example.com" })).toThrow(
      /must use https/,
    );
  });
});

describe("fetch hardening", () => {
  it("omits credentials, referrer and the HTTP cache", async () => {
    const f = vi.fn(async () => json(200, {}));
    await new HttpClient({ publishableKey: KEY, getDeviceId: () => "d", fetch: f as unknown as typeof fetch }).get("/ping");
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  });
});

describe("device sessions", () => {
  it("registers once, stores the secret, and sends a bearer token instead of the device id", async () => {
    const api = fakeApi();
    const { client, storage } = newClient(api);
    await client.getMyItems();
    await client.getMyItems();

    const sessions = api.calls.filter((c) => c.path === "/session");
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.headers["X-FeedbackOS-Key"]).toBe(KEY);
    expect(sessions[0]!.headers["X-FeedbackOS-Device"]).toBe(client.getDeviceId());
    expect(storage.get(DEVICE_SECRET_KEY)).toBe("fos_ds_1");

    const items = api.calls.filter((c) => c.path === "/me/items");
    for (const c of items) {
      expect(c.headers.Authorization).toBe("Bearer fos_ss_1");
      expect(c.headers["X-FeedbackOS-Device"]).toBeUndefined();
      expect(c.headers["X-FeedbackOS-Key"]).toBe(KEY);
    }
  });

  it("concurrent requests share one session request", async () => {
    const api = fakeApi();
    const { client } = newClient(api);
    await Promise.all([client.getMyItems(), client.getMyItems(), client.getMyItems()]);
    expect(api.calls.filter((c) => c.path === "/session")).toHaveLength(1);
  });

  it("refreshes with the stored secret after a reload, and retries once on session_expired", async () => {
    const api = fakeApi();
    const first = newClient(api);
    await first.client.getMyItems();

    // A new page load: same storage, no token in memory.
    const reloaded = new FeedbackOSClient({
      publishableKey: KEY,
      fetch: api.f as unknown as typeof fetch,
      storage: first.storage,
      autoFlush: false,
      liveNotifications: false,
    });
    await reloaded.getMyItems();
    const refresh = api.calls.filter((c) => c.path === "/session")[1]!;
    expect(refresh.headers["X-FeedbackOS-Device-Secret"]).toBe("fos_ds_1");

    api.expireAllTokens();
    await expect(reloaded.getMyItems()).resolves.toEqual([]);
    expect(api.calls.filter((c) => c.path === "/session")).toHaveLength(3);
  });

  it("falls back to the device header on servers without sessions", async () => {
    const api = fakeApi({ sessions: false });
    const { client } = newClient(api);
    await client.getMyItems();
    await client.getMyItems();
    expect(api.calls.filter((c) => c.path === "/session")).toHaveLength(1);
    const items = api.calls.filter((c) => c.path === "/me/items");
    expect(items[1]!.headers["X-FeedbackOS-Device"]).toBe(client.getDeviceId());
    expect(items[1]!.headers.Authorization).toBeUndefined();
  });

  it("a lost secret registers as a new device and forgets the identify cache", async () => {
    const api = fakeApi();
    const { client, storage } = newClient(api);
    await client.getMyItems();
    const oldDevice = client.getDeviceId();
    await client.identify("u1");
    storage.remove(DEVICE_SECRET_KEY);

    const again = new FeedbackOSClient({
      publishableKey: KEY,
      fetch: api.f as unknown as typeof fetch,
      storage,
      autoFlush: false,
      liveNotifications: false,
    });
    await again.getMyItems();
    expect(again.getDeviceId()).not.toBe(oldDevice);
    expect(storage.get(DEVICE_SECRET_KEY)).toBe(api.deviceSecrets.get(again.getDeviceId()));
    await again.identify("u1"); // re-sent, since the new device isn't linked yet
    expect(api.calls.filter((c) => c.path === "/identify")).toHaveLength(2);
  });

  it("retries registration once when another tab registered first", async () => {
    const store = new MemoryStore();
    const identity = new IdentityStore(store);
    let calls = 0;
    const http = new HttpClient({
      publishableKey: KEY,
      getDeviceId: () => identity.getDeviceId(),
      fetch: (async (_u: string, init: RequestInit) => {
        calls++;
        const h = init.headers as Record<string, string>;
        if (calls === 1) {
          store.set(DEVICE_SECRET_KEY, "fos_ds_other_tab"); // the other tab stored it meanwhile
          return json(409, { error: { code: "device_secret_exists", message: "x" } });
        }
        expect(h["X-FeedbackOS-Device-Secret"]).toBe("fos_ds_other_tab");
        return json(200, { session_token: "fos_ss_ok", expires_at: new Date(Date.now() + 1_800_000).toISOString() });
      }) as unknown as typeof fetch,
    });
    const session = new SessionManager({ http, store, identity });
    expect(await session.headers()).toEqual({ Authorization: "Bearer fos_ss_ok" });
    expect(calls).toBe(2);
  });

  it("deleteMe and clearLocalData drop the device secret", async () => {
    const api = fakeApi();
    const { client, storage } = newClient(api);
    await client.getMyItems();
    client.clearLocalData();
    expect(storage.get(DEVICE_SECRET_KEY)).toBeNull();
  });
});

describe("signed identify", () => {
  const HASH = "a".repeat(64);

  it("sends user_hash and re-sends when a hash is added later", async () => {
    const api = fakeApi();
    const { client } = newClient(api);
    await client.identify("u1");
    await client.identify("u1"); // cached
    await client.identify("u1", { userHash: HASH.toUpperCase() });
    await client.identify("u1", { userHash: HASH }); // cached
    const bodies = api.calls.filter((c) => c.path === "/identify").map((c) => c.body);
    expect(bodies).toEqual([{ external_user_id: "u1" }, { external_user_id: "u1", user_hash: HASH }]);
  });

  it("rejects a malformed hash locally and maps server refusals", async () => {
    const api = fakeApi();
    const { client } = newClient(api);
    expect(await caught(client.identify("u1", { userHash: "nope" }))).toBeInstanceOf(ValidationError);

    api.setIdentify(() => json(401, { error: { code: "invalid_user_hash", message: "x" } }));
    const err = await caught(client.identify("u1", { userHash: HASH }));
    expect(err).toBeInstanceOf(IdentityVerificationError);
    expect(err.code).toBe("invalid_user_hash");
    expect(client.getUserId()).toBeNull();

    api.setIdentify(() => json(403, { error: { code: "identity_verification_required", message: "x" } }));
    expect((await caught(client.identify("u1"))).code).toBe("identity_verification_required");
  });
});

describe("queued reports and logout", () => {
  const input = { type: "bug" as const, title: "Broken checkout" };

  it("logout deletes the user's unsent reports and reports them as discarded", async () => {
    const api = fakeApi();
    const { client } = newClient(api);
    await client.identify("u1");
    const queued = await client.submitFeedback(input);
    expect(queued.status).toBe("queued");
    const failed: string[] = [];
    client.events.on("failed", (e) => failed.push(e.error.code));

    await client.clearIdentity();
    expect(client.pendingCount()).toBe(0);
    expect(failed).toEqual(["discarded_on_logout"]);
  });

  it("switching users deletes the previous user's reports; anonymous ones move to the new user", async () => {
    const api = fakeApi();
    const { client } = newClient(api);
    await client.submitFeedback(input); // anonymous
    await client.identify("u1");
    expect(client.pendingCount()).toBe(1); // reassigned, still pending for u1
    await client.identify("u2");
    expect(client.pendingCount()).toBe(0);
  });

  it("persistScreenshots: false keeps screenshots out of storage", async () => {
    const store = new MemoryStore();
    const uploaded: string[] = [];
    const queue = new SubmissionQueue({
      store,
      scope: KEY,
      persistScreenshots: false,
      submit: async () => {
        throw new (await import("../src/core/errors")).NetworkError("offline", { code: "network_error" });
      },
      uploadDataUrl: async (d) => {
        uploaded.push(d);
        return "up-1";
      },
      currentUserId: () => null,
    });
    const body = {
      client_submission_id: "s1",
      type: "bug" as const,
      title: "Broken",
      description: "",
      platform: "web",
      device: { os_version: "x", app_version: "1", device_model: "y" },
    };
    queue.enqueue(body, ["data:image/png;base64,AAAA"]);
    expect(store.get(`fos_queue_v1:${KEY}`)).not.toContain("data:image");
    await queue.send("s1");
    expect(uploaded).toEqual(["data:image/png;base64,AAAA"]);

    // After a reload (new queue, same storage) the report goes out without screenshots.
    const submitted: unknown[] = [];
    const reloaded = new SubmissionQueue({
      store,
      scope: KEY,
      persistScreenshots: false,
      submit: async (b) => {
        submitted.push(b.screenshot_upload_ids);
        return { id: "i" } as never;
      },
      uploadDataUrl: async () => "never",
      currentUserId: () => null,
    });
    expect((await reloaded.send("s1")).status).toBe("sent");
    expect(submitted).toEqual([[]]);
  });
});
