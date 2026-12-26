// Wire types for the /v1/sdk API (backend: src/contracts/sdk.ts).

export type FeedbackType = "bug" | "feature";
export type ItemStatus = "open" | "planned" | "in_progress" | "shipped" | "closed";

export interface SdkConfig {
  app_id: string;
  config_version: number;
  enabled: boolean;
  /** True on the free plan. Informational: the SDK shows no branding. */
  branding: boolean;
  board: { enabled: boolean };
  roadmap: { enabled: boolean };
  realtime?: { enabled: boolean };
  /**
   * The hosted public board at `<app>.feedbackos.dev`. `url` carries no identity,
   * so it is safe to share. Absent on older servers (treated as disabled).
   */
  public_board?: { enabled: boolean; url: string };
  categories: string[];
  statuses: ItemStatus[];
  limits: {
    max_screenshots: number;
    max_screenshot_bytes: number;
    screenshot_types: string[];
  };
}

/** A one-time public board link signed in as the current end user (5-minute expiry, single use). */
export interface BoardHandoff {
  url: string;
  expires_at: string;
}

export interface PingResponse {
  ok: true;
  app_id: string;
}

export interface UploadReservation {
  upload_id: string;
  method: "PUT";
  url: string;
  headers: Record<string, string>;
  expires_at: string;
}

export interface DeviceInfo {
  os_version: string;
  app_version: string;
  build?: string;
  device_model: string;
  locale?: string;
}

export interface SubmitFeedbackBody {
  client_submission_id: string;
  type: FeedbackType;
  title: string;
  description: string;
  category?: string;
  platform?: string;
  device: DeviceInfo;
  screenshot_upload_ids: string[];
}

export interface SubmittedItem {
  id: string;
  type: FeedbackType;
  title: string;
  description: string;
  category: string | null;
  platform?: string | null;
  status: ItemStatus;
  is_public: boolean;
  created_at: string;
}

export interface BoardItem {
  id: string;
  title: string;
  description: string;
  category: string | null;
  status: ItemStatus;
  vote_count: number;
  has_voted: boolean;
  is_mine: boolean;
  created_at: string;
}

export interface BoardPage {
  data: BoardItem[];
  next_cursor: string | null;
}

export interface Roadmap {
  planned: BoardItem[];
  in_progress: BoardItem[];
  shipped: BoardItem[];
}

export interface VoteResult {
  vote_count: number;
  has_voted: boolean;
}

/** Whether the app this person is running has a shipped fix. */
export interface FixInfo {
  /** `ready`: it is in a newer version than theirs. `available`: they have it. */
  state: "ready" | "available";
  /** The version with the fix. Null on the web, where a deploy reaches everyone. */
  version: string | null;
  platform: "ios" | "android" | "web";
  /** App Store or Google Play page, when the team set one. */
  store_url: string | null;
}

export interface MyItem {
  id: string;
  type: FeedbackType;
  title: string;
  status: ItemStatus;
  has_unread: boolean;
  /** `voted`: someone else's public request this person voted for; read-only. Absent on older servers. */
  relation?: "submitted" | "voted";
  /** Set on shipped items when the team said which version has it. */
  fix?: FixInfo | null;
  last_activity_at: string;
  created_at: string;
}

export interface ThreadReply {
  id: string;
  author: "developer" | "me";
  body: string;
  created_at: string;
}

export interface ThreadEvent {
  kind: "status_changed";
  to_status: ItemStatus | null;
  created_at: string;
}

export interface Thread extends MyItem {
  description: string;
  replies: ThreadReply[];
  events: ThreadEvent[];
}

/** `POST /v1/sdk/me/stream-ticket`: single-use, valid for 60 seconds. */
export interface StreamTicket {
  ticket: string;
  expires_at: string;
}

/** `POST /v1/sdk/session`. `device_secret` only on the first call from a device. */
export interface SessionResponse {
  device_secret?: string;
  session_token: string;
  expires_at: string;
}
