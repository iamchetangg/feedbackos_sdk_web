import type { KeyValueStore } from "./storage";

export const DEVICE_ID_KEY = "fos_device_id_v1";
export const USER_ID_KEY = "fos_external_user_id_v1";

/** Lowercase RFC 4122 v4 UUID. */
export function uuidv4(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID().toLowerCase();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Holds the anonymous per-browser device id and the identified external user id.
 * Both are persisted, so a reload keeps the same end user on the server.
 */
export class IdentityStore {
  private deviceId: string | null = null;

  constructor(private readonly store: KeyValueStore) {}

  getDeviceId(): string {
    if (this.deviceId) return this.deviceId;
    const saved = this.store.get(DEVICE_ID_KEY);
    if (saved && UUID_RE.test(saved)) {
      this.deviceId = saved;
    } else {
      this.deviceId = uuidv4();
      this.store.set(DEVICE_ID_KEY, this.deviceId);
    }
    return this.deviceId;
  }

  getExternalUserId(): string | null {
    return this.store.get(USER_ID_KEY);
  }

  setExternalUserId(id: string | null): void {
    if (id === null) this.store.remove(USER_ID_KEY);
    else this.store.set(USER_ID_KEY, id);
  }

  /** Forget everything: a new device id is generated on next use. */
  clear(): void {
    this.deviceId = null;
    this.store.remove(DEVICE_ID_KEY);
    this.store.remove(USER_ID_KEY);
  }
}
