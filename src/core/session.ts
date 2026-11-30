// Device sessions (POST /v1/sdk/session). The first call from a browser registers a device
// secret, which is kept next to the device id; every call returns a 30-minute session token
// that is sent as `Authorization: Bearer` instead of the bare device id. Once a device has a
// secret, the server refuses the device id alone, so a copied device id is useless.
import { FeedbackOSError, NotFoundError } from "./errors";
import type { HttpClient } from "./http";
import type { IdentityStore } from "./identity";
import type { KeyValueStore } from "./storage";
import type { SessionResponse } from "./types";

export const DEVICE_SECRET_KEY = "fos_device_secret_v1";
/** Refresh this long before the server's expiry. */
export const REFRESH_EARLY_MS = 60_000;
const MAX_TTL_MS = 30 * 60_000;
const MIN_TTL_MS = 5 * 60_000;

/** Supplies auth headers for SDK requests and reacts to auth errors. */
export interface AuthProvider {
  headers(): Promise<Record<string, string>>;
  /** Called with the code of a 401. Resolves true when the request should be retried once. */
  onAuthError(code: string): Promise<boolean>;
}

export interface SessionManagerOptions {
  http: HttpClient;
  store: KeyValueStore;
  identity: IdentityStore;
  now?: () => number;
  log?: (...args: unknown[]) => void;
  /** The stored secret was rejected and this browser registered as a new device. */
  onDeviceReset?: () => void;
}

export class SessionManager implements AuthProvider {
  private token: string | null = null;
  private refreshAt = 0;
  private pending: Promise<void> | null = null;
  /** The server has no sessions (404): use the legacy device header until reload. */
  private legacy = false;
  private readonly now: () => number;

  constructor(private readonly o: SessionManagerOptions) {
    this.now = o.now ?? (() => Date.now());
  }

  get usingLegacyAuth(): boolean {
    return this.legacy;
  }

  async headers(): Promise<Record<string, string>> {
    if (!this.legacy && (!this.token || this.now() >= this.refreshAt)) await this.refresh();
    if (this.legacy || !this.token) return { "X-FeedbackOS-Device": this.o.identity.getDeviceId() };
    return { Authorization: `Bearer ${this.token}` };
  }

  async onAuthError(code: string): Promise<boolean> {
    if (this.legacy) return false;
    if (code !== "session_expired" && code !== "session_required") return false;
    this.token = null;
    await this.refresh();
    return !this.legacy && this.token !== null;
  }

  /** Forget the token and secret (deleteMe / clearLocalData). The next request registers again. */
  reset(): void {
    this.token = null;
    this.refreshAt = 0;
    this.o.store.remove(DEVICE_SECRET_KEY);
  }

  /** One refresh at a time; concurrent requests wait for the same one. */
  refresh(): Promise<void> {
    this.pending ??= this.fetchSession().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async fetchSession(retried = false): Promise<void> {
    const secret = this.o.store.get(DEVICE_SECRET_KEY);
    let res: SessionResponse;
    try {
      res = await this.o.http.request<SessionResponse>("POST", "/session", {
        keyOnly: true,
        headers: {
          "X-FeedbackOS-Device": this.o.identity.getDeviceId(),
          ...(secret ? { "X-FeedbackOS-Device-Secret": secret } : {}),
        },
      });
    } catch (err) {
      if (err instanceof NotFoundError) {
        this.o.log?.("sessions not supported by this server; using device header auth");
        this.legacy = true;
        return;
      }
      if (err instanceof FeedbackOSError && !retried) {
        // Another tab registered first and has probably just stored the secret.
        if (err.code === "device_secret_exists") return this.fetchSession(true);
        if (err.code === "device_secret_invalid") {
          // Lost or wrong secret: this device can't be recovered. Start over as a new device.
          this.o.log?.("device secret rejected; registering as a new device");
          this.o.store.remove(DEVICE_SECRET_KEY);
          this.o.identity.clear();
          this.o.onDeviceReset?.();
          return this.fetchSession(true);
        }
      }
      throw err;
    }
    if (res.device_secret) this.o.store.set(DEVICE_SECRET_KEY, res.device_secret);
    this.token = res.session_token;
    // Trust the server's expiry but bound it, in case the browser clock is off.
    const now = this.now();
    const serverMs = Date.parse(res.expires_at) - now;
    const ttl = Number.isFinite(serverMs) && serverMs > MIN_TTL_MS && serverMs <= MAX_TTL_MS ? serverMs : MIN_TTL_MS;
    this.refreshAt = now + ttl - REFRESH_EARLY_MS;
  }
}
