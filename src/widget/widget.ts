import type { FeedbackOSClient } from "../client";
import type { BoardController } from "../controllers/board";
import type { ThreadsController } from "../controllers/threads";
import type { FeedbackType, SdkConfig } from "../core/types";
import { ICONS, el, text } from "./dom";
import { STYLES } from "./styles";
import { derivePrimaryPalette, primaryCss } from "./theme";
import { FormDraft, FormView } from "./views/form";
import { HomeView } from "./views/home";
import { ThreadView } from "./views/thread";
import type { Route, View, ViewContext, WidgetTab } from "./views/types";

export type { WidgetTab } from "./views/types";

/** `"default"` is the corner popup; `"fill"` covers the viewport, leaving a 12px margin on every edge. */
export type PanelSize = "default" | "fill";

export interface WidgetOptions {
  /** Show the floating launcher button (default true). Set false to open only via `FeedbackOS.open()`. */
  launcher?: boolean;
  /**
   * What the launcher opens: `"home"` (Board | Roadmap | My requests, with a
   * "New request" button) or `"form"` (straight to the feedback form). Default `"home"`.
   */
  launcherOpens?: "home" | "form";
  /** Launcher and panel corner (default "bottom-right"). */
  position?: "bottom-right" | "bottom-left";
  /** Panel size when it opens (default "default"). See {@link PanelSize}. */
  size?: PanelSize;
  /** Show the expand/shrink button in the panel header so users can switch size (default true). */
  expandable?: boolean;
  /** Launcher text (default "Feedback"). */
  launcherLabel?: string;
  /** "light", "dark", or "auto" to follow the OS (default "auto"). */
  theme?: "light" | "dark" | "auto";
  /**
   * Your brand colour, e.g. "#0ea5e9" (also `rgb()`, and named colours in browsers).
   * The tint, the text on it and accent text are derived from it for light and dark mode.
   */
  primaryColor?: string;
  /** Stacking order of the launcher and panel (default 2147483000). */
  zIndex?: number;
  /** Show the category picker when the app has categories (default true). */
  showCategory?: boolean;
  /** Type selected when the form opens (default "bug"). */
  defaultType?: FeedbackType;
  /** How often an open thread is re-fetched while live notifications are down (default 4000 ms). */
  threadPollingMs?: number;
  /** Element to mount into (default document.body). */
  container?: HTMLElement;
}

interface Entry {
  route: Route;
  /** Null for views below the top that haven't been built yet. */
  view: View | null;
  /** `data-key` of the control that pushed the next view, focused again on back. */
  returnFocus: string | null;
}

let uid = 0;

/** Drop-in feedback widget rendered in a Shadow DOM so host-page CSS cannot leak in. */
export class FeedbackWidget {
  readonly host: HTMLElement;
  private readonly shadow: ShadowRoot;
  private readonly root: HTMLDivElement;
  private readonly launcherBtn: HTMLButtonElement;
  private readonly launcherBadge: HTMLElement;
  private readonly opts: Required<Omit<WidgetOptions, "primaryColor" | "container" | "threadPollingMs">> &
    Pick<WidgetOptions, "primaryColor" | "container" | "threadPollingMs">;
  private config: SdkConfig | null = null;
  private isOpen = false;
  private panel: HTMLElement | null = null;
  private scrim: HTMLElement | null = null;
  private heading: HTMLElement | null = null;
  private backBtn: HTMLButtonElement | null = null;
  private sizeBtn: HTMLButtonElement | null = null;
  private size: PanelSize;
  private destroyed = false;
  /** Side-by-side layouts need this much viewport width. */
  private readonly wideQuery =
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 760px)") : null;
  private readonly onWideChange = () => this.layoutChanged();
  private wasSplit = false;
  private waitingForBody = false;
  private bodyHost: HTMLElement | null = null;
  private restoreFocus: HTMLElement | null = null;
  private stack: Entry[] = [];
  private readonly ids = `fos${++uid}`;
  private readonly draft: FormDraft;
  private threadsCtl: ThreadsController | null = null;
  private boardCtl: BoardController | null = null;
  private readonly offUnread: () => void;
  private readonly ctx: ViewContext;

  constructor(
    private readonly client: FeedbackOSClient,
    options: WidgetOptions = {},
  ) {
    this.opts = {
      launcher: true,
      launcherOpens: "home",
      position: "bottom-right",
      size: "default",
      expandable: true,
      launcherLabel: "Feedback",
      theme: "auto",
      zIndex: 2147483000,
      showCategory: true,
      defaultType: "bug",
      ...options,
    };
    this.draft = new FormDraft(this.opts.defaultType);
    this.size = this.opts.size === "fill" ? "fill" : "default";

    this.host = document.createElement("feedbackos-widget");
    this.host.setAttribute("data-theme", this.opts.theme);
    this.shadow = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLES + this.accentCss();
    this.root = document.createElement("div");
    this.root.className = "root";
    this.root.style.setProperty("--fos-z", String(this.opts.zIndex));
    this.shadow.append(style, this.root);

    this.launcherBtn = document.createElement("button");
    this.launcherBtn.type = "button";
    this.launcherBtn.className = `launcher ${this.posClass()}`;
    this.launcherBtn.setAttribute("aria-haspopup", "dialog");
    this.launcherBtn.innerHTML = ICONS.chat;
    this.launcherBadge = text("span", "", "launcher-badge");
    this.launcherBadge.setAttribute("aria-hidden", "true");
    this.launcherBtn.append(text("span", this.opts.launcherLabel), this.launcherBadge);
    this.launcherBtn.hidden = true;
    this.launcherBtn.addEventListener("click", () =>
      this.opts.launcherOpens === "form" ? this.open() : this.openHome(),
    );
    this.root.append(this.launcherBtn);
    this.setLauncherBadge(client.unreadCount ?? 0);
    this.offUnread = client.events.on("unreadCount", ({ count }) => this.setLauncherBadge(count));

    this.ctx = {
      client,
      shadow: this.shadow,
      ids: this.ids,
      config: () => this.config,
      threads: () => (this.threadsCtl ??= client.createThreadsController()),
      board: () => (this.boardCtl ??= client.createBoardController()),
      push: (route) => this.push(route),
      reset: (routes) => this.setStack(routes),
      back: () => this.back(),
      canGoBack: () => this.stack.length > 1,
      close: () => this.close(),
      refreshHeader: () => this.refreshHeader(),
      split: () => this.isSplit(),
      threadPollingMs: this.opts.threadPollingMs,
    };
    this.wasSplit = this.isSplit();
    this.wideQuery?.addEventListener?.("change", this.onWideChange);
  }

  private accentCss(): string {
    const color = this.opts.primaryColor;
    if (!color) return "";
    const palette = derivePrimaryPalette(color);
    if (palette) return primaryCss(palette);
    console.warn(`[FeedbackOS] primaryColor "${color}" is not a colour the SDK can read. Using the default.`);
    return "";
  }

  /** Adds the widget to the page. The launcher appears once config confirms the app is enabled. */
  async mount(): Promise<void> {
    this.attachHost();
    try {
      this.config = await this.client.getConfig();
    } catch (err) {
      this.client.log("widget: config unavailable, using defaults", err);
    }
    if (this.config && !this.config.enabled) {
      this.client.log("widget: app is disabled in FeedbackOS, launcher hidden");
      if (this.isOpen) this.close();
      return;
    }
    this.launcherBtn.hidden = !this.opts.launcher || this.isOpen;
    for (const e of this.stack) e.view?.configChanged?.();
    if (this.opts.launcher) void this.client.refreshUnread(); // launcher badge
  }

  /**
   * Puts the host element on the page. Before `<body>` exists (a script in `<head>`
   * calling `open()`), it waits for DOMContentLoaded so the panel still shows.
   */
  private attachHost(): void {
    if (this.host.isConnected || this.destroyed) return;
    const target = this.opts.container ?? document.body;
    if (target) {
      target.append(this.host);
    } else if (!this.waitingForBody) {
      this.waitingForBody = true;
      document.addEventListener(
        "DOMContentLoaded",
        () => {
          this.waitingForBody = false;
          this.attachHost();
        },
        { once: true },
      );
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.close();
    this.wideQuery?.removeEventListener?.("change", this.onWideChange);
    this.draft.clearShots();
    this.offUnread();
    this.host.remove();
  }

  get opened(): boolean {
    return this.isOpen;
  }

  /** Current panel size. It persists across open/close for the life of the widget. */
  get panelSize(): PanelSize {
    return this.size;
  }

  /** Switches between the corner popup and filling the screen. Works while open or closed. */
  setSize(size: PanelSize): void {
    this.size = size === "fill" ? "fill" : "default";
    this.applySize();
  }

  private applySize(): void {
    const fill = this.size === "fill";
    this.panel?.classList.toggle("fill", fill);
    this.layoutChanged();
    if (!this.sizeBtn) return;
    this.sizeBtn.innerHTML = fill ? ICONS.shrink : ICONS.expand;
    this.sizeBtn.setAttribute("aria-label", fill ? "Shrink" : "Expand");
    this.sizeBtn.setAttribute("aria-pressed", String(fill));
  }

  private isSplit(): boolean {
    return this.size === "fill" && (this.wideQuery?.matches ?? true);
  }

  /** Re-lays out open views when side-by-side starts or stops. */
  private layoutChanged(): void {
    const split = this.isSplit();
    if (split === this.wasSplit) return;
    this.wasSplit = split;
    if (!this.isOpen) return;
    const [first, second] = this.stack;
    // A conversation stacked on My requests folds into the side-by-side view.
    if (split && this.stack.length === 2 && first!.route.view === "home" && second!.route.view === "thread") {
      this.setStack([{ view: "home", tab: "requests", itemId: second!.route.itemId }]);
      return;
    }
    for (const e of [...this.stack]) e.view?.layoutChanged?.();
  }

  /** The screen on top: "form", "home" or "thread". Null while closed. */
  get currentView(): Route["view"] | null {
    return this.isOpen ? (this.top()?.route.view ?? null) : null;
  }

  /** Opens the feedback form. */
  open(opts: { type?: FeedbackType } = {}): void {
    const view = this.top()?.view;
    if (this.isOpen && this.stack.length === 1 && view instanceof FormView) {
      if (opts.type) view.setType(opts.type, false);
      return;
    }
    this.show([{ view: "form", type: opts.type }]);
  }

  /** Opens Board | Roadmap | My requests. An unavailable tab falls back to the first one. */
  openHome(tab?: WidgetTab): void {
    this.show([{ view: "home", tab }]);
  }

  /** Opens one request's conversation, with My requests behind it. */
  openThread(itemId: string): void {
    if (!this.isSplit()) {
      this.show([{ view: "home", tab: "requests" }, { view: "thread", itemId }]);
      return;
    }
    const top = this.top()?.view;
    if (this.isOpen && this.stack.length === 1 && top instanceof HomeView) top.openThread(itemId);
    else this.show([{ view: "home", tab: "requests", itemId }]);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.destroyViews();
    this.threadsCtl?.dispose();
    this.boardCtl?.dispose();
    this.threadsCtl = this.boardCtl = null;
    this.panel?.remove();
    this.scrim?.remove();
    this.panel = this.scrim = this.heading = this.backBtn = this.sizeBtn = this.bodyHost = null;
    this.launcherBtn.setAttribute("aria-expanded", "false");
    const canShowLauncher = this.opts.launcher && !(this.config && !this.config.enabled);
    this.launcherBtn.hidden = !canShowLauncher;
    (this.restoreFocus ?? (canShowLauncher ? this.launcherBtn : null))?.focus();
    this.restoreFocus = null;
    this.client.events.emit("close", {});
  }

  // ── Navigation ─────────────────────────────────────────────────────────

  private top(): Entry | undefined {
    return this.stack[this.stack.length - 1];
  }

  private show(routes: Route[]): void {
    if (this.config && !this.config.enabled) {
      this.client.log("widget: app is disabled in FeedbackOS");
      return;
    }
    if (!this.host.isConnected) {
      // Opened from code with no launcher mounted yet (e.g. `widget: false`).
      this.attachHost();
      void this.mount();
    }
    const opening = !this.isOpen;
    if (opening) this.openPanel();
    this.setStack(routes);
    if (!opening) return;
    const top = this.top()!.view!;
    this.client.events.emit("open", {
      view: routes[routes.length - 1]!.view,
      ...(top instanceof FormView ? { type: this.draft.type } : {}),
      ...(top instanceof HomeView ? { tab: top.tab } : {}),
    });
  }

  private createView(route: Route): View {
    switch (route.view) {
      case "form":
        if (route.type) this.draft.type = route.type;
        return new FormView(this.ctx, this.draft, this.opts.showCategory);
      case "home":
        return new HomeView(this.ctx, route.tab, route.itemId);
      case "thread":
        return new ThreadView(this.ctx, route.itemId, this.opts.threadPollingMs);
    }
  }

  private setStack(routes: Route[]): void {
    if (!this.isOpen || !routes.length) return;
    this.destroyViews();
    // Only the top view is built now. The ones below are built on back.
    for (const route of routes) this.stack.push({ route, view: null, returnFocus: null });
    this.activateTop();
  }

  private push(route: Route): void {
    const current = this.top();
    if (!this.isOpen || !current) return;
    current.returnFocus = (this.shadow.activeElement as HTMLElement | null)?.getAttribute("data-key") ?? null;
    this.stack.push({ route, view: null, returnFocus: null });
    this.activateTop();
  }

  private back(): void {
    if (this.stack.length < 2) return;
    this.stack.pop()!.view?.destroy();
    const prev = this.top()!;
    if (prev.view) {
      this.attach(prev);
      prev.view.resume?.();
    } else {
      this.activateTop(false);
    }
    const again = prev.returnFocus && this.shadow.querySelector<HTMLElement>(`[data-key="${prev.returnFocus}"]`);
    if (again) again.focus();
    else prev.view!.focusFirst();
  }

  private activateTop(focus = true): void {
    const entry = this.top()!;
    entry.view = this.createView(entry.route);
    this.attach(entry);
    if (focus) entry.view.focusFirst();
  }

  private destroyViews(): void {
    for (const e of this.stack.splice(0).reverse()) e.view?.destroy();
  }

  private attach(entry: Entry): void {
    if (!this.bodyHost || !this.panel || !entry.view) return;
    this.bodyHost.replaceChildren(entry.view.element);
    this.panel.classList.toggle("tall", !!entry.view.tall);
    this.refreshHeader();
  }

  private refreshHeader(): void {
    const view = this.top()?.view;
    if (!this.heading || !this.backBtn || !view) return;
    this.heading.textContent = view.title;
    this.backBtn.hidden = this.stack.length < 2;
  }

  // ── Panel ──────────────────────────────────────────────────────────────

  private posClass() {
    return this.opts.position === "bottom-left" ? "pos-left" : "pos-right";
  }

  private setLauncherBadge(count: number): void {
    this.launcherBadge.hidden = count <= 0;
    this.launcherBadge.textContent = count <= 0 ? "" : count > 99 ? "99+" : String(count);
    if (count > 0) this.launcherBtn.setAttribute("aria-label", `${this.opts.launcherLabel}, ${count} unread`);
    else this.launcherBtn.removeAttribute("aria-label");
  }

  private openPanel(): void {
    this.isOpen = true;
    const active = document.activeElement;
    this.restoreFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    this.launcherBtn.hidden = true;
    this.launcherBtn.setAttribute("aria-expanded", "true");

    this.scrim = document.createElement("div");
    this.scrim.className = "scrim";
    this.scrim.addEventListener("click", () => this.close());

    const panel = (this.panel = document.createElement("div"));
    panel.className = `panel ${this.posClass()}`;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", `${this.ids}-title`);
    panel.addEventListener("keydown", (e) => this.onKeydown(e));
    panel.addEventListener("paste", (e) => this.onPaste(e));
    panel.addEventListener("dragover", (e) => {
      if (!this.acceptsFiles() || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      panel.classList.add("dropping");
    });
    panel.addEventListener("dragleave", () => panel.classList.remove("dropping"));
    panel.addEventListener("drop", (e) => {
      panel.classList.remove("dropping");
      if (!this.acceptsFiles() || !e.dataTransfer?.files.length) return;
      e.preventDefault();
      this.addFiles(Array.from(e.dataTransfer.files));
    });

    const header = el("div", { class: "header" });
    this.backBtn = el("button", { type: "button", class: "icon-btn back", "aria-label": "Back" }) as HTMLButtonElement;
    this.backBtn.innerHTML = ICONS.back;
    this.backBtn.hidden = true;
    this.backBtn.addEventListener("click", () => this.back());
    this.heading = el("h2", { class: "title", id: `${this.ids}-title` });
    const closeBtn = el("button", { type: "button", class: "icon-btn", "aria-label": "Close" });
    closeBtn.innerHTML = ICONS.close;
    closeBtn.addEventListener("click", () => this.close());
    header.append(this.backBtn, this.heading);
    if (this.opts.expandable) {
      this.sizeBtn = el("button", { type: "button", class: "icon-btn", "data-key": "size" }) as HTMLButtonElement;
      this.sizeBtn.addEventListener("click", () => this.setSize(this.size === "fill" ? "default" : "fill"));
      header.append(this.sizeBtn);
    }
    header.append(closeBtn);
    this.bodyHost = el("div", { class: "panel-body" });
    panel.append(header, this.bodyHost);

    this.applySize();
    this.root.append(this.scrim, panel);
  }

  private acceptsFiles(): boolean {
    return this.top()?.view?.acceptsFiles?.() ?? false;
  }

  private addFiles(files: Blob[]): void {
    if (this.acceptsFiles()) this.top()!.view!.addFiles?.(files);
  }

  private onPaste(e: ClipboardEvent) {
    if (!this.acceptsFiles()) return;
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    this.addFiles(files);
  }

  private onKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key !== "Tab" || !this.panel) return;
    const focusable = this.focusable();
    if (!focusable.length) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = this.shadow.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  private focusable(): HTMLElement[] {
    if (!this.panel) return [];
    return Array.from(
      this.panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([type="file"]):not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((n) => n.getAttribute("tabindex") !== "-1" && !n.closest("[hidden]"));
  }
}
