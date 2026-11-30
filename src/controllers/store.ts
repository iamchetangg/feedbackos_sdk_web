import { Emitter } from "../core/emitter";
import { FeedbackOSError } from "../core/errors";

/**
 * Minimal observable state container. Works with any UI library:
 * React's `useSyncExternalStore(c.subscribe, c.getState)`, Vue `shallowRef`,
 * Svelte stores, or plain DOM code.
 */
export class Store<S extends object> {
  private state: S;
  private readonly emitter = new Emitter<{ change: S }>();

  constructor(initial: S) {
    this.state = initial;
  }

  /** Current state. A new object after every change, so it is safe to compare by reference. */
  getState = (): S => this.state;

  /** Calls `listener` after every change. Returns an unsubscribe function. */
  subscribe = (listener: (state: S) => void): (() => void) => this.emitter.on("change", listener);

  /** True after `dispose()`. Late async results are dropped. */
  protected disposed = false;

  protected set(patch: Partial<S>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.emitter.emit("change", this.state);
  }

  protected destroyStore(): void {
    this.disposed = true;
    this.emitter.clear();
  }
}

/** Status of one async resource. */
export type LoadStatus = "idle" | "loading" | "ready" | "error";

export function toError(err: unknown): FeedbackOSError {
  if (err instanceof FeedbackOSError) return err;
  return new FeedbackOSError(err instanceof Error ? err.message : "Something went wrong", { code: "unknown_error" });
}
