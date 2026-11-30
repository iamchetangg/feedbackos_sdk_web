import type { BoardController, BoardSort, BoardState } from "../../controllers/board";
import type { BoardItem } from "../../core/types";
import { ICONS, button, el, friendlyError, keepFocus, statusChip, text } from "../dom";
import type { ViewContext } from "./types";

/** One tab inside the home view. */
export interface Tab {
  readonly element: HTMLElement;
  /** The tab became visible (first time or again). */
  show(): void;
  /** `ctx.split()` changed. */
  layoutChanged?(): void;
  destroy(): void;
}

function voteButton(item: BoardItem, board: BoardController, busy: boolean): HTMLElement {
  const votes = `${item.vote_count} ${item.vote_count === 1 ? "vote" : "votes"}`;
  const b = el("button", {
    type: "button",
    class: "vote",
    "data-key": `vote:${item.id}`,
    "aria-pressed": String(item.has_voted),
    "aria-label": `${item.has_voted ? "Remove vote" : "Upvote"}: ${item.title}, ${votes}`,
  });
  if (busy) b.setAttribute("aria-busy", "true");
  b.innerHTML = ICONS.vote;
  b.append(text("span", String(item.vote_count)));
  b.addEventListener("click", () => void board.toggleVote(item.id));
  return b;
}

export function boardCard(item: BoardItem, board: BoardController, state: BoardState, opts: { showStatus: boolean }) {
  const li = el("li", { class: "card" });
  const main = el("div", { class: "card-main" });
  main.append(text("strong", item.title, "card-title"));
  if (item.description) main.append(text("p", item.description, "card-desc"));
  const meta = el("div", { class: "card-meta" });
  if (opts.showStatus) meta.append(statusChip(item.status));
  if (item.category) meta.append(text("span", item.category, "tag"));
  if (item.is_mine) meta.append(text("span", "Yours", "tag tag-mine"));
  if (meta.childElementCount) main.append(meta);
  li.append(main, voteButton(item, board, state.voting.includes(item.id)));
  return li;
}

export function alertBox(message: string): HTMLElement {
  const a = text("div", message, "alert");
  a.setAttribute("role", "alert");
  return a;
}

export function placeholder(message: string, opts: { retry?: () => void; error?: boolean } = {}): HTMLElement {
  const box = el("div", { class: `placeholder${opts.error ? " is-error" : ""}`, role: opts.error ? "alert" : "status" });
  box.append(text("p", message));
  if (opts.retry) box.append(button("Try again", "secondary small", opts.retry, { "data-key": "retry" }));
  return box;
}

export class BoardTab implements Tab {
  readonly element = el("div", { class: "tab-body" });
  private readonly list = el("div", { class: "tab-content" });
  private readonly sortBtns: Record<BoardSort, HTMLButtonElement>;
  private readonly unsubscribe: () => void;
  private readonly board: BoardController;

  constructor(private readonly ctx: ViewContext) {
    this.board = ctx.board();
    const toolbar = el("div", { class: "toolbar", role: "group", "aria-label": "Sort" });
    const mk = (sort: BoardSort, label: string) => {
      const b = button(label, "seg", () => void this.board.setSort(sort), { "aria-pressed": "false" });
      toolbar.append(b);
      return b;
    };
    this.sortBtns = { top: mk("top", "Top"), new: mk("new", "New") };
    this.element.append(toolbar, this.list);
    this.unsubscribe = this.board.subscribe(() => this.render());
    this.render();
  }

  show(): void {
    if (this.board.getState().boardStatus === "idle") void this.board.load();
  }

  destroy(): void {
    this.unsubscribe();
  }

  private render(): void {
    keepFocus(this.ctx.shadow, () => {
      const s = this.board.getState();
      for (const [sort, b] of Object.entries(this.sortBtns)) b.setAttribute("aria-pressed", String(s.sort === sort));
      const nodes: HTMLElement[] = [];
      if (s.items.length === 0) {
        if (s.boardStatus === "error") nodes.push(placeholder(friendlyError(s.error), { error: true, retry: () => void this.board.load() }));
        else if (s.boardStatus === "ready") nodes.push(placeholder("No public requests yet. Share an idea and others can vote on it."));
        else nodes.push(placeholder("Loading…"));
      } else {
        if (s.error) nodes.push(alertBox(friendlyError(s.error)));
        const ul = el("ul", { class: "cards", "aria-busy": String(s.boardStatus === "loading") });
        for (const item of s.items) ul.append(boardCard(item, this.board, s, { showStatus: true }));
        nodes.push(ul);
        if (s.hasMore) {
          const more = button(s.isLoadingMore ? "Loading…" : "Load more", "secondary small", () => void this.board.loadMore(), {
            "data-key": "more",
          });
          more.toggleAttribute("disabled", s.isLoadingMore);
          nodes.push(more);
        }
      }
      this.list.replaceChildren(...nodes);
    });
  }
}

const COLUMNS = [
  ["planned", "Planned"],
  ["in_progress", "In progress"],
  ["shipped", "Shipped"],
] as const;

export class RoadmapTab implements Tab {
  readonly element = el("div", { class: "tab-body" });
  private readonly unsubscribe: () => void;
  private readonly board: BoardController;

  constructor(private readonly ctx: ViewContext) {
    this.board = ctx.board();
    this.unsubscribe = this.board.subscribe(() => this.render());
    this.render();
  }

  show(): void {
    if (this.board.getState().roadmapStatus === "idle") void this.board.loadRoadmap();
  }

  destroy(): void {
    this.unsubscribe();
  }

  private render(): void {
    keepFocus(this.ctx.shadow, () => {
      const s = this.board.getState();
      const r = s.roadmap;
      if (!r) {
        this.element.replaceChildren(
          s.roadmapStatus === "error"
            ? placeholder(friendlyError(s.error), { error: true, retry: () => void this.board.loadRoadmap() })
            : placeholder("Loading…"),
        );
        return;
      }
      if (!r.planned.length && !r.in_progress.length && !r.shipped.length) {
        this.element.replaceChildren(placeholder("The roadmap is empty for now. Check back soon."));
        return;
      }
      const nodes: HTMLElement[] = [];
      if (s.error) nodes.push(alertBox(friendlyError(s.error)));
      for (const [key, label] of COLUMNS) {
        const items = r[key];
        const section = el("section", { class: "column", "aria-labelledby": `${this.ctx.ids}-rm-${key}` });
        const h = el("h3", { class: "column-title", id: `${this.ctx.ids}-rm-${key}` });
        h.append(text("span", "", `dot st-${key}`), label, text("span", String(items.length), "count"));
        section.append(h);
        if (items.length) {
          const ul = el("ul", { class: "cards" });
          for (const item of items) ul.append(boardCard(item, this.board, s, { showStatus: false }));
          section.append(ul);
        } else {
          section.append(text("p", "Nothing here yet.", "muted small"));
        }
        nodes.push(section);
      }
      this.element.replaceChildren(...nodes);
    });
  }
}
