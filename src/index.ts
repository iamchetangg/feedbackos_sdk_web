export { FeedbackOS, type InitOptions } from "./feedbackos";
export {
  FeedbackOSClient,
  SDK_VERSION,
  type ClientEvents,
  type ClientOptions,
  type IdentifyOptions,
  type SubmitFeedbackInput,
  type SubmitFeedbackResult,
} from "./client";
export {
  FeedbackOSError,
  NetworkError,
  AuthenticationError,
  IdentityVerificationError,
  SubscriptionError,
  ValidationError,
  RateLimitError,
  PayloadTooLargeError,
  StorageError,
  UploadNotFoundError,
  UploadInvalidError,
  NotFoundError,
  ServerError,
  isRetryable,
} from "./core/errors";
export { FeedbackWidget, type PanelSize, type WidgetOptions, type WidgetTab } from "./widget/widget";
export { Store, type LoadStatus } from "./controllers/store";
export { derivePrimaryPalette, type PrimaryPalette, type PrimaryTokens } from "./widget/theme";
export {
  ThreadsController,
  DEFAULT_THREAD_POLLING_MS,
  type ThreadsState,
  type WatchOptions,
} from "./controllers/threads";
export {
  BoardController,
  type BoardState,
  type BoardSort,
  type BoardControllerOptions,
} from "./controllers/board";
export type { FixAvailableEvent, ReplyReceivedEvent, StatusChangedEvent } from "./core/realtime";
export type { KeyValueStore } from "./core/storage";
export type * from "./core/types";
