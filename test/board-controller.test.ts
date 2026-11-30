import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackOSClient, type BoardItem } from "../src";
import { MemoryStore } from "../src/core/storage";
import { json } from "./helpers";

const KEY = "fos_pk_test12345";

function item(n: number, over: Partial<BoardItem> = {}): BoardItem {
  return {
    id: `0000000${n}-0000-4000-8000-000000000000`,
    title: `Idea ${n}`,
    description: "",
    category: null,
    status: "open",
    vote_count: n,
    has_voted: false,
    is_mine: false,
    created_at: "2026-11-20T10:00:00Z",
    ...over,
  };
}

let voteStatus: number;
let roadmapStatus: number;
let boardDelay: Record<string, Promise<void>>;
const requests: URL[] = [];

const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
  const url = new URL(input);
  requests.push(url);
  const path = url.pathname.replace("/v1/sdk", "");
  if (path === "/board") {
    const sort = url.searchParams.get("sort")!;
    if (boardDelay[sort]) await boardDelay[sort];
    if (url.searchParams.get("cursor") === "c2") return json(200, { data: [item(1), item(3)], next_cursor: null });
    return json(200, { data: sort === "new" ? [item(9)] : [item(1), item(2)], next_cursor: sort === "top" ? "c2" : null });
  }
  if (path === "/roadmap") {
    if (roadmapStatus >= 400) return json(roadmapStatus, { error: { code: "server_error", message: "x" } });
    return json(200, { planned: [item(1)], in_progress: [], shipped: [] });
  }
  const m = path.match(/^\/items\/([^/]+)\/vote$/);
  if (m) {
    if (voteStatus >= 400) return json(voteStatus, { error: { code: "rate_limited", message: "slow down" } });
    const voted = init.method === "POST";
    return json(200, { vote_count: voted ? 42 : 41, has_voted: voted });
  }
  return json(404, null);
});

function makeBoard() {
  return new FeedbackOSClient({
    publishableKey: KEY,
    fetch: fetchMock as unknown as typeof fetch,
    storage: new MemoryStore(),
    autoFlush: false,
    liveNotifications: false,
  }).createBoardController({ pageSize: 2 });
}

beforeEach(() => {
  voteStatus = 200;
  roadmapStatus = 200;
  boardDelay = {};
  requests.length = 0;
  fetchMock.mockClear();
});

const boardCalls = () => requests.filter((u) => u.pathname.endsWith("/board"));

describe("BoardController", () => {
  it("loads a page and appends the next one without duplicates", async () => {
    const b = makeBoard();
    await b.load();
    expect(b.getState()).toMatchObject({ boardStatus: "ready", hasMore: true, nextCursor: "c2" });
    expect(boardCalls()[0]!.searchParams.get("limit")).toBe("2");
    const first = b.loadMore();
    const second = b.loadMore(); // guarded while loading
    await Promise.all([first, second]);
    expect(boardCalls()).toHaveLength(2);
    expect(b.getState().items.map((i) => i.title)).toEqual(["Idea 1", "Idea 2", "Idea 3"]);
    expect(b.getState().hasMore).toBe(false);
    await b.loadMore();
    expect(boardCalls()).toHaveLength(2);
  });

  it("reloads on sort change and skips an unchanged sort", async () => {
    const b = makeBoard();
    await b.load();
    await b.setSort("top");
    expect(boardCalls()).toHaveLength(1);
    await b.setSort("new");
    expect(b.getState().sort).toBe("new");
    expect(b.getState().items.map((i) => i.title)).toEqual(["Idea 9"]);
  });

  it("drops a slower, older load", async () => {
    let release!: () => void;
    boardDelay.top = new Promise((r) => (release = r));
    const b = makeBoard();
    const top = b.load("top");
    await b.load("new");
    release();
    await top;
    expect(b.getState().items.map((i) => i.title)).toEqual(["Idea 9"]);
  });

  it("votes optimistically and confirms with the server's numbers", async () => {
    const b = makeBoard();
    await b.load();
    await b.loadRoadmap();
    const id = item(1).id;
    const p = b.toggleVote(id);
    expect(b.getState().items[0]).toMatchObject({ has_voted: true, vote_count: 2 });
    expect(b.getState().voting).toEqual([id]);
    expect(await b.toggleVote(id)).toBe(false); // in flight
    expect(await p).toBe(true);
    expect(b.getState().items[0]).toMatchObject({ has_voted: true, vote_count: 42 });
    expect(b.getState().roadmap!.planned[0]).toMatchObject({ has_voted: true, vote_count: 42 });
    expect(b.getState().voting).toEqual([]);
  });

  it("rolls a failed vote back", async () => {
    const b = makeBoard();
    await b.load();
    voteStatus = 429;
    expect(await b.toggleVote(item(2).id)).toBe(false);
    expect(b.getState().items[1]).toMatchObject({ has_voted: false, vote_count: 2 });
    expect(b.getState().error!.code).toBe("rate_limited");
  });

  it("tracks board and roadmap status separately", async () => {
    const b = makeBoard();
    await b.load();
    roadmapStatus = 500;
    await b.loadRoadmap();
    expect(b.getState()).toMatchObject({ boardStatus: "ready", roadmapStatus: "error" });
    expect(b.getState().items).toHaveLength(2);
  });
});
