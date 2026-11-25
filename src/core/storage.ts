/** Minimal key-value storage. Defaults to localStorage, falling back to memory. */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class MemoryStore implements KeyValueStore {
  private readonly map = new Map<string, string>();
  get(key: string) {
    return this.map.get(key) ?? null;
  }
  set(key: string, value: string) {
    this.map.set(key, value);
  }
  remove(key: string) {
    this.map.delete(key);
  }
}

/**
 * Uses localStorage when it is available and writable (it can throw in private
 * windows, sandboxed iframes or when quota is full); otherwise keeps values in memory.
 */
export class BrowserStore implements KeyValueStore {
  private readonly memory = new MemoryStore();

  get(key: string): string | null {
    try {
      const v = globalThis.localStorage?.getItem(key);
      if (v !== null && v !== undefined) return v;
    } catch {
      /* fall through */
    }
    return this.memory.get(key);
  }

  set(key: string, value: string): void {
    this.memory.set(key, value);
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* memory copy is kept */
    }
  }

  remove(key: string): void {
    this.memory.remove(key);
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}
