import type { FeedbackOSClient } from "../client";
import type { FeedbackOSError } from "../core/errors";
import type { BoardItem, Roadmap, VoteResult } from "../core/types";
import { Store, toError, type LoadStatus } from "./store";

export type BoardSort = "top" | "new";

export interface BoardState {
  sort: BoardSort;
  boardStatus: LoadStatus;
  items: BoardItem[];
  nextCursor: string | null;
  hasMore: boolean;
  isLoadingMore: boolean;
  roadmapStatus: LoadStatus;
  roadmap: Roadmap | null;
  /** Ids with a vote request in flight. */
  voting: string[];
  /** Last error from a load or vote. */
  error: FeedbackOSError | null;
}

export interface BoardControllerOptions {
  /** Page size for `load` and `loadMore` (default 25). */
  pageSize?: number;
}

/**
 * Headless state for the public board (sort, paging, votes) and the roadmap.
 * The web counterpart of the Flutter SDK's `BoardBloc`.
 *
 * ```ts
 * const board = FeedbackOS.createBoardController();
 * board.subscribe((s) => render(s));
 * await board.load("top");
 * await board.toggleVote(itemId); // optimistic, rolled back on failure
 * ```
 */
export class BoardController extends Store<BoardState> {
  private readonly pageSize: number;
  private loadSeq = 0;

  constructor(
    private readonly client: FeedbackOSClient,
    opts: BoardControllerOptions = {},
  ) {
    super({
      sort: "top",
      boardStatus: "idle",
      items: [],
      nextCursor: null,
      hasMore: false,
      isLoadingMore: false,
      roadmapStatus: "idle",
      roadmap: null,
      voting: [],
      error: null,
    });
    this.pageSize = opts.pageSize ?? 25;
  }

  /** Loads the first page. Defaults to the current sort. */
  async load(sort: BoardSort = this.getState().sort): Promise<void> {
    const seq = ++this.loadSeq;
    this.set({ sort, boardStatus: "loading", isLoadingMore: false, error: null });
    try {
      const page = await this.client.getBoard({ sort, limit: this.pageSize });
      if (seq !== this.loadSeq) return; // superseded by a newer load
      this.set({ boardStatus: "ready", items: page.data, nextCursor: page.next_cursor, hasMore: !!page.next_cursor });
    } catch (err) {
      if (seq === this.loadSeq) this.set({ boardStatus: "error", error: toError(err) });
    }
  }

  /** Switches sort and reloads. No-op when the sort is unchanged and loaded. */
  setSort(sort: BoardSort): Promise<void> {
    const s = this.getState();
    if (s.sort === sort && s.boardStatus === "ready") return Promise.resolve();
    return this.load(sort);
  }

  /** Appends the next page. No-op while loading or at the end. */
  async loadMore(): Promise<void> {
    const s = this.getState();
    if (!s.nextCursor || s.boardStatus !== "ready" || s.isLoadingMore) return;
    const seq = this.loadSeq;
    this.set({ isLoadingMore: true, error: null });
    try {
      const page = await this.client.getBoard({ sort: s.sort, cursor: s.nextCursor, limit: this.pageSize });
      if (seq !== this.loadSeq) return;
      const seen = new Set(this.getState().items.map((i) => i.id));
      this.set({
        isLoadingMore: false,
        items: [...this.getState().items, ...page.data.filter((i) => !seen.has(i.id))],
        nextCursor: page.next_cursor,
        hasMore: !!page.next_cursor,
      });
    } catch (err) {
      if (seq === this.loadSeq) this.set({ isLoadingMore: false, error: toError(err) });
    }
  }

  async loadRoadmap(): Promise<void> {
    this.set({ roadmapStatus: "loading", error: null });
    try {
      this.set({ roadmapStatus: "ready", roadmap: await this.client.getRoadmap() });
    } catch (err) {
      this.set({ roadmapStatus: "error", error: toError(err) });
    }
  }

  /**
   * Votes or unvotes. The count changes immediately, is confirmed with the
   * server's numbers, and is rolled back on failure. Resolves false on failure.
   */
  async toggleVote(itemId: string): Promise<boolean> {
    const s = this.getState();
    if (s.voting.includes(itemId)) return false;
    const current = this.find(itemId);
    if (!current) return false;
    const wasVoted = current.has_voted;
    const optimistic: VoteResult = {
      has_voted: !wasVoted,
      vote_count: Math.max(0, current.vote_count + (wasVoted ? -1 : 1)),
    };
    this.set({ voting: [...s.voting, itemId], error: null, ...this.patchItem(itemId, optimistic) });
    try {
      const res = wasVoted ? await this.client.unvote(itemId) : await this.client.vote(itemId);
      this.set({ voting: this.without(itemId), ...this.patchItem(itemId, res) });
      return true;
    } catch (err) {
      const rollback = { has_voted: current.has_voted, vote_count: current.vote_count };
      this.set({ voting: this.without(itemId), error: toError(err), ...this.patchItem(itemId, rollback) });
      return false;
    }
  }

  clearError(): void {
    if (this.getState().error) this.set({ error: null });
  }

  dispose(): void {
    this.loadSeq++;
    this.destroyStore();
  }

  private without(itemId: string): string[] {
    return this.getState().voting.filter((id) => id !== itemId);
  }

  private find(itemId: string): BoardItem | undefined {
    const { items, roadmap } = this.getState();
    return (
      items.find((i) => i.id === itemId) ??
      (roadmap ? [...roadmap.planned, ...roadmap.in_progress, ...roadmap.shipped].find((i) => i.id === itemId) : undefined)
    );
  }

  private patchItem(itemId: string, v: VoteResult): Pick<BoardState, "items" | "roadmap"> {
    const fix = (list: BoardItem[]) =>
      list.map((i) => (i.id === itemId ? { ...i, has_voted: v.has_voted, vote_count: v.vote_count } : i));
    const { items, roadmap } = this.getState();
    return {
      items: fix(items),
      roadmap: roadmap
        ? { planned: fix(roadmap.planned), in_progress: fix(roadmap.in_progress), shipped: fix(roadmap.shipped) }
        : null,
    };
  }
}
