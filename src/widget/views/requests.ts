import type { ThreadsController } from "../../controllers/threads";
import type { MyItem } from "../../core/types";
import { ICONS, button, el, friendlyError, keepFocus, statusChip, text, timeAgo } from "../dom";
import { placeholder, type Tab } from "./board";
import { ThreadView } from "./thread";
import type { ViewContext } from "./types";

function metaLine(item: MyItem): HTMLElement {
  const meta = el("span", { class: "row-meta" });
  if (item.has_unread) {
    meta.append(text("span", "", "unread-dot"), text("span", item.fix || item.relation === "voted" ? "New update" : "New reply", "unread-label"), ` · ${timeAgo(item.last_activity_at)}`);
    return meta;
  }
  meta.textContent = `${item.relation === "voted" ? "You voted · Requested" : "Sent"} ${timeAgo(item.created_at)}`;
  const created = Date.parse(item.created_at);
  const active = Date.parse(item.last_activity_at);
  if (item.fix) meta.textContent += ` · ${item.fix.state === "ready" ? `Fix ready${item.fix.version ? ` in ${item.fix.version}` : ""}` : "Available to you"}`;
  else if (active - created > 60_000) meta.textContent += ` · Active ${timeAgo(item.last_activity_at)}`;
  return meta;
}

const byActivity = (items: MyItem[]) =>
  [...items].sort((a, b) => Date.parse(b.last_activity_at) - Date.parse(a.last_activity_at));

/**
 * "My requests": this user's reports and ideas, newest activity first.
 *
 * In a filled, wide panel it shows the list as a sidebar with the selected
 * conversation beside it. Otherwise a row pushes the conversation on top.
 */
export class RequestsTab implements Tab {
  readonly element = el("div", { class: "requests" });
  /** The list itself, in both layouts. */
  private readonly list = el("div", { class: "tab-body" });
  private readonly side = el("div", { class: "req-side" });
  private readonly detail = el("div", { class: "req-detail" });
  private readonly threads: ThreadsController;
  private readonly unsubscribe: () => void;
  private lastItems: MyItem[] | null = null;
  private lastStatus = "";
  private lastSelected: string | null = null;
  private split = false;
  private selected: string | null;
  /** True when the user chose `selected` (a click or `openThread`), not the newest-first default. */
  private picked: boolean;
  private pane: ThreadView | null = null;

  constructor(
    private readonly ctx: ViewContext,
    initialThread?: string,
  ) {
    this.threads = ctx.threads();
    this.selected = initialThread ?? null;
    this.picked = !!initialThread;

    const footer = el("div", { class: "req-side-footer" });
    footer.append(button("New request", "submit new-request", () => ctx.push({ view: "form" }), { "data-key": "side-new" }));
    footer.querySelector("button")!.insertAdjacentHTML("afterbegin", ICONS.plus);
    this.side.append(footer);

    this.unsubscribe = this.threads.subscribe(() => this.render());
    this.applyLayout();
  }

  show(): void {
    if (this.threads.getState().itemsStatus === "idle") void this.threads.loadMyItems();
    else void this.threads.refreshMyItems();
    this.pane?.resume();
  }

  layoutChanged(): void {
    const wasSplit = this.split;
    this.applyLayout();
    if (!wasSplit || this.split) return;
    // Shrinking with a conversation the user opened: keep it open, stacked on top of the list.
    // One that was only shown by default goes away, back to the plain list.
    const onScreen = this.element.isConnected && !this.ctx.canGoBack();
    const keep = this.picked && this.selected && onScreen ? this.selected : null;
    this.selected = null;
    this.picked = false;
    if (keep) this.ctx.push({ view: "thread", itemId: keep });
  }

  /** Selects a conversation in the side-by-side layout. */
  select(itemId: string): void {
    if (!this.split) {
      this.ctx.push({ view: "thread", itemId });
      return;
    }
    this.picked = true;
    if (itemId === this.selected && this.pane) return;
    this.selected = itemId;
    this.showPane();
    this.render();
  }

  destroy(): void {
    this.unsubscribe();
    this.closePane();
  }

  private applyLayout(): void {
    this.split = this.ctx.split();
    if (this.split) {
      this.element.className = "requests req-split";
      // The list lives directly in the tab when stacked, so move it back into the sidebar.
      this.side.prepend(this.list);
      this.element.replaceChildren(this.side, this.detail);
      this.showPane();
    } else {
      this.closePane();
      this.element.className = "requests";
      this.element.replaceChildren(this.list);
    }
    this.lastItems = null; // rows differ between layouts (selection)
    this.render();
  }

  private showPane(): void {
    if (!this.split) return;
    if (this.pane && this.selected && this.pane.itemId === this.selected) return;
    this.closePane();
    if (this.selected) {
      this.pane = new ThreadView(this.ctx, this.selected, this.ctx.threadPollingMs);
      this.detail.replaceChildren(this.pane.element);
    } else {
      const s = this.threads.getState();
      this.detail.replaceChildren(
        placeholder(s.itemsStatus === "ready" && !s.items.length ? "Your conversations with the team show up here." : "Select a request to see the conversation."),
      );
    }
  }

  private closePane(): void {
    this.pane?.destroy();
    this.pane = null;
  }

  private render(): void {
    const s = this.threads.getState();
    if (this.split) {
      const sorted = byActivity(s.items);
      // Keep a conversation open: the newest one, or the next one if the selected one went away.
      if (s.itemsStatus === "ready" && (!this.selected || !s.items.some((i) => i.id === this.selected))) {
        const next = sorted[0]?.id ?? null;
        if (next !== this.selected) {
          this.selected = next;
          this.picked = false;
          this.showPane();
        }
      }
    }
    // The controller also changes for thread and unread updates; skip those.
    const selected = this.split ? this.selected : null;
    if (s.items === this.lastItems && s.itemsStatus === this.lastStatus && selected === this.lastSelected) return;
    this.lastItems = s.items;
    this.lastStatus = s.itemsStatus;
    this.lastSelected = selected;

    keepFocus(this.ctx.shadow, () => {
      if (!s.items.length) {
        if (s.itemsStatus === "error") {
          this.list.replaceChildren(placeholder(friendlyError(s.error), { error: true, retry: () => void this.threads.loadMyItems() }));
        } else if (s.itemsStatus === "ready") {
          const empty = el("div", { class: "placeholder empty" });
          const icon = el("div", { class: "empty-icon" });
          icon.innerHTML = ICONS.inbox;
          empty.append(
            icon,
            text("h3", "No requests yet"),
            text("p", "Your bug reports and ideas show up here, with replies from the team."),
            button("Send feedback", "secondary small", () => this.ctx.push({ view: "form" }), { "data-key": "empty-new" }),
          );
          this.list.replaceChildren(empty);
        } else {
          this.list.replaceChildren(placeholder("Loading…"));
        }
        return;
      }
      const ul = el("ul", { class: "rows" });
      for (const item of byActivity(s.items)) {
        const li = el("li");
        const row = el("button", {
          type: "button",
          class: `row${item.has_unread ? " is-unread" : ""}`,
          "data-key": `req:${item.id}`,
        });
        const main = el("span", { class: "row-main" });
        const top = el("span", { class: "row-top" });
        top.append(text("strong", item.title, "row-title"), statusChip(item.status));
        main.append(top, metaLine(item));
        row.append(main);
        if (selected) {
          if (item.id === selected) row.setAttribute("aria-current", "true");
        } else {
          const chev = el("span", { class: "row-chevron" });
          chev.innerHTML = ICONS.chevron;
          row.append(chev);
        }
        row.addEventListener("click", () => this.select(item.id));
        li.append(row);
        ul.append(li);
      }
      this.list.replaceChildren(ul);
    });
  }
}
