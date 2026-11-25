import { FeedbackOSClient, type ClientEvents, type ClientOptions, type SubmitFeedbackInput } from "./client";
import { FeedbackOSError } from "./core/errors";

export type InitOptions = ClientOptions;

let client: FeedbackOSClient | null = null;

function requireClient(): FeedbackOSClient {
  if (!client) {
    throw new FeedbackOSError("FeedbackOS.init() must be called first", { code: "not_initialized" });
  }
  return client;
}

/**
 * The FeedbackOS SDK. Call `FeedbackOS.init({ publishableKey })` once, then use the
 * other methods anywhere in your app.
 */
export const FeedbackOS = {
  /**
   * Initialises the SDK. Calling it again with the same key returns the existing
   * client; a different key throws until `reset()` is called.
   */
  init(options: InitOptions): FeedbackOSClient {
    if (client) {
      if (client.publishableKey === options.publishableKey?.trim()) return client;
      throw new FeedbackOSError("FeedbackOS is already initialised with a different key. Call reset() first.", {
        code: "already_initialized",
      });
    }
    client = new FeedbackOSClient(options);
    client.start();
    client.getConfig().catch((err) => client?.log("config fetch failed", err));
    return client;
  },

  /** True once `init()` has run. */
  get isInitialized(): boolean {
    return client !== null;
  },

  /** The underlying client (throws before `init()`). */
  get client(): FeedbackOSClient {
    return requireClient();
  },

  /**
   * Tears the SDK down. With `{ clearData: true }` it also forgets this browser's
   * device id, identity and queued submissions.
   */
  reset(opts: { clearData?: boolean } = {}): void {
    if (!client) return;
    if (opts.clearData) client.clearLocalData();
    client.dispose();
    client = null;
  },

  identify: (externalUserId: string) => requireClient().identify(externalUserId),
  clearIdentity: () => requireClient().clearIdentity(),
  deleteMe: () => requireClient().deleteMe(),
  getDeviceId: () => requireClient().getDeviceId(),
  getConfig: (opts?: { forceRefresh?: boolean }) => requireClient().getConfig(opts),
  ping: () => requireClient().ping(),

  submitFeedback: (input: SubmitFeedbackInput) => requireClient().submitFeedback(input),
  flushQueue: () => requireClient().flushQueue(),

  getBoard: (opts?: Parameters<FeedbackOSClient["getBoard"]>[0]) => requireClient().getBoard(opts),
  getRoadmap: () => requireClient().getRoadmap(),
  vote: (itemId: string) => requireClient().vote(itemId),
  unvote: (itemId: string) => requireClient().unvote(itemId),

  getUnreadCount: () => requireClient().getUnreadCount(),
  getMyItems: () => requireClient().getMyItems(),
  getThread: (itemId: string) => requireClient().getThread(itemId),
  sendReply: (itemId: string, body: string) => requireClient().sendReply(itemId, body),
  markThreadRead: (itemId: string) => requireClient().markThreadRead(itemId),

  /** Subscribes to SDK events. Returns an unsubscribe function. */
  on<K extends keyof ClientEvents>(event: K, listener: (payload: ClientEvents[K]) => void): () => void {
    return requireClient().events.on(event, listener);
  },
};
