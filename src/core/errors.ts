/** Base class for every error the SDK throws. */
export class FeedbackOSError extends Error {
  /** Backend error code (e.g. `invalid_key`), or an SDK-side code such as `network_error`. */
  readonly code: string;
  /** HTTP status, when the error came from a response. */
  readonly status?: number;
  readonly details?: unknown;

  constructor(message: string, opts: { code: string; status?: number; details?: unknown }) {
    super(message);
    this.name = new.target.name;
    this.code = opts.code;
    this.status = opts.status;
    this.details = opts.details;
  }
}

/** The request never got a response (offline, DNS, CORS, timeout). Retryable. */
export class NetworkError extends FeedbackOSError {}
/** The publishable key is missing, malformed or revoked (401). */
export class AuthenticationError extends FeedbackOSError {}
/**
 * `identify()` was refused: `invalid_user_hash` (the hash doesn't match the id) or
 * `identity_verification_required` (the app requires a `userHash`).
 */
export class IdentityVerificationError extends FeedbackOSError {}
/** The workspace needs an active plan (402). */
export class SubscriptionError extends FeedbackOSError {}
/** The request body was rejected (400). Not retryable. */
export class ValidationError extends FeedbackOSError {}
/** Too many requests (429). `retryAfter` is in seconds when the server sent it. */
export class RateLimitError extends FeedbackOSError {
  readonly retryAfter?: number;
  constructor(message: string, opts: { code: string; status?: number; details?: unknown; retryAfter?: number }) {
    super(message, opts);
    this.retryAfter = opts.retryAfter;
  }
}
/** The body or file is too large (413, `payload_too_large`). */
export class PayloadTooLargeError extends FeedbackOSError {}
/** The workspace is out of screenshot storage (413, `storage_limit_reached`). */
export class StorageError extends FeedbackOSError {}
/** A screenshot upload id was unknown or expired (422). */
export class UploadNotFoundError extends FeedbackOSError {}
/** A screenshot upload did not match its reservation (422). */
export class UploadInvalidError extends FeedbackOSError {}
/** The item or route was not found (404). */
export class NotFoundError extends FeedbackOSError {}
/** A 5xx or an unexpected response. Retryable. */
export class ServerError extends FeedbackOSError {}

/** True for errors that are worth retrying later (offline, 5xx, rate limits). */
export function isRetryable(err: unknown): boolean {
  return err instanceof NetworkError || err instanceof ServerError || err instanceof RateLimitError;
}

/** Maps an HTTP error response to the matching typed error. */
export function errorFromResponse(
  status: number,
  body: unknown,
  retryAfterHeader?: string | null,
): FeedbackOSError {
  const err = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  const code = typeof err?.code === "string" ? err.code : `http_${status}`;
  const message = typeof err?.message === "string" ? err.message : `Request failed with status ${status}`;
  const opts = { code, status, details: err?.details };

  switch (code) {
    case "unauthorized":
    case "invalid_key":
    case "session_required":
    case "session_expired":
    case "device_secret_invalid":
    case "device_secret_exists":
    // The site isn't in the app's allowed origins: a setup problem, so pause like a bad key.
    case "origin_not_allowed":
      return new AuthenticationError(message, opts);
    case "invalid_user_hash":
    case "identity_verification_required":
      return new IdentityVerificationError(message, opts);
    case "subscription_required":
      return new SubscriptionError(message, opts);
    case "invalid_request":
      return new ValidationError(message, opts);
    case "payload_too_large":
      return new PayloadTooLargeError(message, opts);
    case "storage_limit_reached":
      return new StorageError(message, opts);
    case "upload_not_found":
      return new UploadNotFoundError(message, opts);
    case "upload_invalid":
      return new UploadInvalidError(message, opts);
    case "not_found":
      return new NotFoundError(message, opts);
    case "rate_limited":
      return new RateLimitError(message, { ...opts, retryAfter: parseRetryAfter(retryAfterHeader) });
  }

  if (status === 401) return new AuthenticationError(message, opts);
  if (status === 402) return new SubscriptionError(message, opts);
  if (status === 400) return new ValidationError(message, opts);
  if (status === 404) return new NotFoundError(message, opts);
  if (status === 413) return new PayloadTooLargeError(message, opts);
  if (status === 429) return new RateLimitError(message, { ...opts, retryAfter: parseRetryAfter(retryAfterHeader) });
  return new ServerError(message, opts);
}

function parseRetryAfter(value?: string | null): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return n;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.round((date - Date.now()) / 1000));
}
