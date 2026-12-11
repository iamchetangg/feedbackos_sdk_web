import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedbackOSClient } from "../src";
import { MemoryStore } from "../src/core/storage";
import { caught, json } from "./helpers";

const KEY = "fos_pk_test12345";
const BOARD = "https://acme.feedbackos.dev";

function config(publicBoard?: { enabled: boolean; url: string }) {
  return {
    app_id: "11111111-1111-4111-8111-111111111111",
    config_version: 1,
    enabled: true,
    branding: false,
    board: { enabled: true },
    roadmap: { enabled: true },
    ...(publicBoard ? { public_board: publicBoard } : {}),
    categories: [],
    statuses: ["open", "planned", "in_progress", "shipped", "closed"],
    limits: { max_screenshots: 3, max_screenshot_bytes: 5_242_880, screenshot_types: ["image/png"] },
  };
}

type Handler = () => Response | Promise<Response>;

function newClient(routes: Record<string, Handler>) {
  const f = vi.fn(async (input: string, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${new URL(input).pathname.replace("/v1/sdk", "")}`;
    const handler = routes[key];
    if (!handler) return json(404, { error: { code: "not_found", message: key } });
    return handler();
  });
  const client = new FeedbackOSClient({
    publishableKey: KEY,
    fetch: f as unknown as typeof fetch,
    storage: new MemoryStore(),
    autoFlush: false,
  });
  return { client, f };
}

function fakeTab() {
  return { opener: {} as unknown, location: { href: "about:blank" }, close: vi.fn() };
}

afterEach(() => vi.restoreAllMocks());

describe("public board", () => {
  it("getPublicBoardUrl returns the URL when published, null otherwise", async () => {
    const on = newClient({ [`GET /config/${KEY}`]: () => json(200, config({ enabled: true, url: BOARD })) });
    expect(await on.client.getPublicBoardUrl()).toBe(BOARD);

    const off = newClient({ [`GET /config/${KEY}`]: () => json(200, config({ enabled: false, url: BOARD })) });
    expect(await off.client.getPublicBoardUrl()).toBeNull();

    const old = newClient({ [`GET /config/${KEY}`]: () => json(200, config()) });
    expect(await old.client.getPublicBoardUrl()).toBeNull();
  });

  it("refetches the config once when the cached copy says the board is off", async () => {
    let enabled = false;
    const { client, f } = newClient({
      [`GET /config/${KEY}`]: () => json(200, config({ enabled, url: BOARD })),
    });
    await client.getConfig();
    enabled = true;
    expect(await client.getPublicBoardUrl()).toBe(BOARD);
    expect(f.mock.calls.filter(([u]) => String(u).includes("/config/"))).toHaveLength(2);
  });

  it("openPublicBoard opens the signed link in a tab it opened first", async () => {
    const tab = fakeTab();
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const { client } = newClient({
      [`GET /config/${KEY}`]: () => json(200, config({ enabled: true, url: BOARD })),
      "POST /board-handoff": () => json(201, { url: `${BOARD}/#h=fos_bh_abc`, expires_at: "2026-12-11T10:05:00Z" }),
    });

    expect(await client.openPublicBoard()).toBe(true);
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe(`${BOARD}/#h=fos_bh_abc`);
  });

  it("falls back to the plain URL when the signed link fails", async () => {
    const tab = fakeTab();
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const { client } = newClient({
      [`GET /config/${KEY}`]: () => json(200, config({ enabled: true, url: BOARD })),
      "POST /board-handoff": () => json(500, { error: { code: "internal_error", message: "boom" } }),
    });

    expect(await client.openPublicBoard()).toBe(true);
    expect(tab.location.href).toBe(BOARD);
  });

  it("rejects with feature_disabled and closes the tab when unpublished", async () => {
    const tab = fakeTab();
    vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const { client } = newClient({
      [`GET /config/${KEY}`]: () => json(200, config({ enabled: false, url: BOARD })),
    });

    const err = await caught(client.openPublicBoard());
    expect(err.code).toBe("feature_disabled");
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe("about:blank");
  });

  it("resolves false when the browser blocks the tab", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    const { client, f } = newClient({});
    expect(await client.openPublicBoard()).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("createPublicBoardLink maps a 404 to feature_disabled", async () => {
    const { client } = newClient({
      "POST /board-handoff": () => json(404, { error: { code: "not_found", message: "off" } }),
    });
    expect((await caught(client.createPublicBoardLink())).code).toBe("feature_disabled");
  });
});
