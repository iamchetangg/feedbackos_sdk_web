type Listener<T> = (payload: T) => void;

/** Tiny typed event emitter. Listener errors are isolated from the SDK. */
export class Emitter<Events extends Record<string, unknown>> {
  private readonly listeners: { [K in keyof Events]?: Set<Listener<Events[K]>> } = {};

  on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void {
    (this.listeners[event] ??= new Set()).add(listener);
    return () => this.off(event, listener);
  }

  off<K extends keyof Events>(event: K, listener: Listener<Events[K]>): void {
    this.listeners[event]?.delete(listener);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    for (const l of [...(this.listeners[event] ?? [])]) {
      try {
        l(payload);
      } catch (err) {
        console.error("[FeedbackOS] event listener threw", err);
      }
    }
  }

  clear(): void {
    for (const k of Object.keys(this.listeners)) delete this.listeners[k as keyof Events];
  }
}
