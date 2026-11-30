import type { FeedbackOSClient } from "../../client";
import type { BoardController } from "../../controllers/board";
import type { ThreadsController } from "../../controllers/threads";
import type { FeedbackType, SdkConfig } from "../../core/types";

export type WidgetTab = "board" | "roadmap" | "requests";

export type Route =
  | { view: "form"; type?: FeedbackType }
  /** `itemId` preselects that conversation when My requests is shown side by side. */
  | { view: "home"; tab?: WidgetTab; itemId?: string }
  | { view: "thread"; itemId: string };

/** What the shell gives every view. */
export interface ViewContext {
  readonly client: FeedbackOSClient;
  readonly shadow: ShadowRoot;
  /** Unique prefix for element ids in this widget. */
  readonly ids: string;
  config(): SdkConfig | null;
  /** Shared for as long as the panel is open; disposed on close. */
  threads(): ThreadsController;
  board(): BoardController;
  push(route: Route): void;
  /** Replaces the whole stack, e.g. "View my requests" after sending. */
  reset(routes: Route[]): void;
  back(): void;
  canGoBack(): boolean;
  close(): void;
  /** Call after `title` changed. */
  refreshHeader(): void;
  /** True while the panel fills a wide screen, so lists and details sit side by side. */
  split(): boolean;
  /** Passed to every `ThreadView`. */
  readonly threadPollingMs?: number;
}

export interface View {
  /** Header text. */
  readonly title: string;
  /** Use the fixed-height panel (lists and chat). */
  readonly tall?: boolean;
  /** Built once; the shell detaches it while another view is on top. */
  readonly element: HTMLElement;
  /** Focus the first useful control after the view is shown. */
  focusFirst(): void;
  /** Shown again after the view above it was popped. */
  resume?(): void;
  /** `ctx.split()` changed (panel resized or the window crossed the breakpoint). */
  layoutChanged?(): void;
  /** App config arrived or changed. */
  configChanged?(): void;
  /** True when files can be pasted or dropped right now. */
  acceptsFiles?(): boolean;
  /** Files pasted or dropped on the panel. */
  addFiles?(files: Blob[]): void;
  destroy(): void;
}
