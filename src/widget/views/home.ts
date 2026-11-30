import { ICONS, el, text } from "../dom";
import { BoardTab, RoadmapTab, type Tab } from "./board";
import { RequestsTab } from "./requests";
import type { View, ViewContext, WidgetTab } from "./types";

const LABELS: Record<WidgetTab, string> = { board: "Board", roadmap: "Roadmap", requests: "My requests" };

/** Tabs the app's config allows. "My requests" is always available. */
export function availableTabs(ctx: Pick<ViewContext, "config">): WidgetTab[] {
  const c = ctx.config();
  const tabs: WidgetTab[] = [];
  if (c?.board.enabled) tabs.push("board");
  if (c?.roadmap.enabled) tabs.push("roadmap");
  tabs.push("requests");
  return tabs;
}

/** Board | Roadmap | My requests, with a "New request" button. The Flutter SDK's container screen. */
export class HomeView implements View {
  readonly title = "Feedback";
  readonly tall = true;
  readonly element = el("div", { class: "view home" });
  private readonly tablist = el("div", { class: "tabs", role: "tablist", "aria-label": "Sections" });
  private readonly tabpanel = el("div", { class: "tabpanel", role: "tabpanel", tabindex: "-1" });
  private readonly tabs = new Map<WidgetTab, Tab>();
  private readonly unsubscribe: () => void;
  private available: WidgetTab[] = [];
  private current: WidgetTab;
  private badge: HTMLElement | null = null;

  constructor(
    private readonly ctx: ViewContext,
    initial?: WidgetTab,
    /** Conversation to select when My requests shows side by side. */
    private readonly initialThread?: string,
  ) {
    this.available = availableTabs(ctx);
    const unread = ctx.threads().getState().unreadCount;
    this.current =
      initial && this.available.includes(initial)
        ? initial
        : unread > 0 // someone replied: start where the reply is
          ? "requests"
          : this.available[0]!;

    const footer = el("div", { class: "footer" });
    const add = el("button", { type: "button", class: "submit new-request" });
    add.innerHTML = ICONS.plus;
    add.append(text("span", "New request"));
    add.addEventListener("click", () => ctx.push({ view: "form" }));
    footer.append(add);

    this.element.append(this.tablist, this.tabpanel, footer);
    this.unsubscribe = ctx.threads().subscribe((s) => this.setBadge(s.unreadCount));
    this.buildTabs();
    this.select(this.current, false);
  }

  get tab(): WidgetTab {
    return this.current;
  }

  /** Shows My requests with this conversation selected (side-by-side layout only). */
  openThread(itemId: string): void {
    this.select("requests", false);
    (this.tabs.get("requests") as RequestsTab | undefined)?.select(itemId);
  }

  layoutChanged(): void {
    this.syncSplit();
    for (const t of this.tabs.values()) t.layoutChanged?.();
  }

  select(tab: WidgetTab, focus = true): void {
    if (!this.available.includes(tab)) tab = this.available[0]!;
    this.current = tab;
    for (const b of Array.from(this.tablist.querySelectorAll<HTMLElement>("[role=tab]"))) {
      const on = b.dataset.tab === tab;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) {
        this.tabpanel.setAttribute("aria-labelledby", b.id);
        if (focus) b.focus();
      }
    }
    let t = this.tabs.get(tab);
    if (!t) {
      t =
        tab === "board"
          ? new BoardTab(this.ctx)
          : tab === "roadmap"
            ? new RoadmapTab(this.ctx)
            : new RequestsTab(this.ctx, this.initialThread);
      this.tabs.set(tab, t);
    }
    this.syncSplit();
    this.tabpanel.replaceChildren(t.element);
    this.tabpanel.scrollTop = 0;
    t.show();
  }

  /** My requests side by side: the tab panel stops scrolling and "New request" moves into the list. */
  private syncSplit(): void {
    this.element.classList.toggle("split", this.ctx.split() && this.current === "requests");
  }

  focusFirst(): void {
    const tab = this.tablist.querySelector<HTMLElement>('[aria-selected="true"]');
    if (tab && !this.tablist.hidden) tab.focus();
    else this.element.querySelector<HTMLElement>(".row, .new-request")?.focus();
  }

  resume(): void {
    this.tabs.get(this.current)?.show();
  }

  configChanged(): void {
    const next = availableTabs(this.ctx);
    if (next.join() === this.available.join()) return;
    this.available = next;
    this.buildTabs();
    this.select(this.current, false);
  }

  destroy(): void {
    this.unsubscribe();
    for (const t of this.tabs.values()) t.destroy();
    this.tabs.clear();
  }

  private buildTabs(): void {
    this.tablist.replaceChildren();
    this.badge = null;
    // A single tab needs no tab bar.
    this.tablist.hidden = this.available.length < 2;
    this.available.forEach((tab, i) => {
      const b = el("button", {
        type: "button",
        role: "tab",
        class: "tab",
        id: `${this.ctx.ids}-tab-${tab}`,
        "data-tab": tab,
      });
      b.append(text("span", LABELS[tab]));
      if (tab === "requests") {
        this.badge = text("span", "", "tab-badge");
        b.append(this.badge);
      }
      b.addEventListener("click", () => this.select(tab));
      b.addEventListener("keydown", (e) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (e.key === "Home" || e.key === "End" || step) {
          e.preventDefault();
          const n = this.available.length;
          const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + step + n) % n;
          this.select(this.available[next]!);
        }
      });
      this.tablist.append(b);
    });
    this.setBadge(this.ctx.threads().getState().unreadCount);
  }

  private setBadge(count: number): void {
    if (!this.badge) return;
    this.badge.hidden = count <= 0;
    this.badge.textContent = count <= 0 ? "" : count > 99 ? "99+" : String(count);
    if (count > 0) this.badge.setAttribute("aria-label", `${count} unread`);
    else this.badge.removeAttribute("aria-label");
  }
}
