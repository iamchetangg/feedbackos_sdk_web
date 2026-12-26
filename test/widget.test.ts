import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackOS, FeedbackOSClient } from "../src";
import { MemoryStore } from "../src/core/storage";
import { FeedbackWidget } from "../src/widget/widget";
import { json } from "./helpers";

const KEY = "fos_pk_test12345";
const CONFIG = {
  app_id: "11111111-1111-4111-8111-111111111111",
  config_version: 1,
  enabled: true,
  branding: true,
  board: { enabled: false },
  roadmap: { enabled: false },
  categories: ["UI", "Billing"],
  statuses: ["open"],
  limits: { max_screenshots: 2, max_screenshot_bytes: 5_242_880, screenshot_types: ["image/jpeg", "image/png"] },
};

const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MY_ITEM = {
  id: ITEM,
  type: "bug",
  title: "Checkout hangs",
  status: "planned",
  has_unread: true,
  last_activity_at: "2026-11-20T12:00:00Z",
  created_at: "2026-11-20T10:00:00Z",
};
const BOARD_ITEM = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  title: "Dark mode",
  description: "Please",
  category: null,
  status: "planned",
  vote_count: 4,
  has_voted: false,
  is_mine: true,
  created_at: "2026-11-01T10:00:00Z",
};

let submitBody: Record<string, unknown> | null;
let submitStatus: number;
let config: typeof CONFIG;
let myItems: Array<typeof MY_ITEM>;
let replies: Array<{ id: string; author: "me" | "developer"; body: string; created_at: string }>;

const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
  const path = new URL(input).pathname;
  const method = init.method ?? "GET";
  if (path.startsWith("/v1/sdk/config/")) return json(200, config);
  if (path === "/v1/sdk/me/items") return json(200, { data: myItems });
  if (path === "/v1/sdk/me/unread") return json(200, { count: myItems.filter((i) => i.has_unread).length });
  if (path === `/v1/sdk/me/items/${ITEM}`) {
    return json(200, { ...myItems[0], description: "It spins forever", replies, events: [{ kind: "status_changed", to_status: "planned", created_at: "2026-11-20T11:00:00Z" }] });
  }
  if (path === `/v1/sdk/me/items/${ITEM}/read`) {
    myItems = myItems.map((i) => ({ ...i, has_unread: false }));
    return json(204, null);
  }
  if (path === `/v1/sdk/me/items/${ITEM}/replies` && method === "POST") {
    const reply = { id: `r${replies.length}`, author: "me" as const, body: JSON.parse(String(init.body)).body, created_at: "2026-11-21T10:00:00Z" };
    replies = [...replies, reply];
    return json(201, reply);
  }
  if (path === "/v1/sdk/board") return json(200, { data: [BOARD_ITEM], next_cursor: null });
  if (path === "/v1/sdk/roadmap") return json(200, { planned: [BOARD_ITEM], in_progress: [], shipped: [] });
  if (path === `/v1/sdk/items/${BOARD_ITEM.id}/vote`) return json(200, { vote_count: 5, has_voted: true });
  if (path === "/v1/sdk/feedback" && init.method === "POST") {
    submitBody = JSON.parse(String(init.body));
    if (submitStatus === 0) throw new TypeError("Failed to fetch");
    if (submitStatus >= 400) return json(submitStatus, { error: { code: "invalid_key", message: "bad key" } });
    return json(201, { id: "i", type: "bug", title: "t", description: "", category: null, status: "open", is_public: false, created_at: "" });
  }
  return json(404, null);
});

function makeClient() {
  return new FeedbackOSClient({
    publishableKey: KEY,
    fetch: fetchMock as unknown as typeof fetch,
    storage: new MemoryStore(),
    autoFlush: false,
    compressImage: async (b) => b,
  });
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function mounted(opts: ConstructorParameters<typeof FeedbackWidget>[1] = {}) {
  const client = makeClient();
  const w = new FeedbackWidget(client, opts);
  await w.mount();
  const $ = <T extends Element = HTMLElement>(sel: string) => w.host.shadowRoot!.querySelector(sel) as T | null;
  const $$ = (sel: string) => Array.from(w.host.shadowRoot!.querySelectorAll(sel));
  return { client, w, $, $$ };
}

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  submitBody = null;
  submitStatus = 201;
  config = { ...CONFIG };
  myItems = [{ ...MY_ITEM }];
  replies = [{ id: "r0", author: "developer", body: "Looking into it", created_at: "2026-11-20T12:00:00Z" }];
  fetchMock.mockClear();
  // happy-dom lacks object URLs for blobs in some versions
  URL.createObjectURL ??= () => "blob:x";
  URL.revokeObjectURL ??= () => {};
});

afterEach(() => {
  FeedbackOS.reset();
  document.body.innerHTML = "";
});

describe("FeedbackWidget", () => {
  it("mounts a launcher inside a shadow root", async () => {
    const { w, $ } = await mounted({ launcherLabel: "Help us" });
    expect(document.body.querySelector("feedbackos-widget")).toBe(w.host);
    const launcher = $<HTMLButtonElement>(".launcher")!;
    expect(launcher.hidden).toBe(false);
    expect(launcher.textContent).toContain("Help us");
    expect(document.body.querySelector(".launcher")).toBeNull(); // isolated
  });

  it("hides the launcher when disabled by option or config", async () => {
    expect((await mounted({ launcher: false })).$<HTMLButtonElement>(".launcher")!.hidden).toBe(true);
    config = { ...CONFIG, enabled: false };
    const { w, $ } = await mounted();
    expect($<HTMLButtonElement>(".launcher")!.hidden).toBe(true);
    w.open();
    expect($(".panel")).toBeNull();
  });

  it("opens the form from the launcher with launcherOpens: form", async () => {
    const { w, $, $$ } = await mounted({ launcherOpens: "form" });
    const opened = vi.fn();
    w["client"].events.on("open", opened);
    $<HTMLButtonElement>(".launcher")!.click();
    const panel = $(".panel")!;
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect($$(".type").map((b) => b.querySelector("strong")!.textContent)).toEqual(["Report bug", "Idea or request"]);
    expect($$("select option").map((o) => o.textContent)).toEqual(["Choose a category", "UI", "Billing"]);
    expect($(".branding")).toBeNull(); // no "Powered by" line, same as the Flutter SDK
    expect($(".submit")!.textContent).toBe("Send report");
    expect(opened).toHaveBeenCalled();
    expect($<HTMLButtonElement>(".launcher")!.hidden).toBe(true);
  });


  it("switches type and keeps typed values", async () => {
    const { w, $ } = await mounted();
    w.open();
    type($<HTMLInputElement>('input[name="title"]')!, "Dark mode");
    $<HTMLButtonElement>('[data-type="feature"]')!.click();
    expect($('[data-type="feature"]')!.getAttribute("aria-checked")).toBe("true");
    expect($<HTMLInputElement>('input[name="title"]')!.value).toBe("Dark mode");
    expect($(".submit")!.textContent).toBe("Send request");
  });

  it("disables submit until the title has 3 characters", async () => {
    const { w, $ } = await mounted();
    w.open();
    const submit = () => $<HTMLButtonElement>(".submit")!;
    expect(submit().disabled).toBe(true);
    type($<HTMLInputElement>('input[name="title"]')!, "ab");
    expect(submit().disabled).toBe(true);
    type($<HTMLInputElement>('input[name="title"]')!, "abc");
    expect(submit().disabled).toBe(false);
  });

  it("submits and shows the success screen", async () => {
    const { w, $ } = await mounted();
    w.open({ type: "feature" });
    type($<HTMLInputElement>('input[name="title"]')!, "Export to CSV");
    type($<HTMLTextAreaElement>("textarea")!, "For reports");
    const select = $<HTMLSelectElement>("select")!;
    select.value = "Billing";
    select.dispatchEvent(new Event("change"));
    $<HTMLFormElement>("form")!.requestSubmit();
    await vi.waitFor(() => expect($(".done")).not.toBeNull());
    expect(submitBody).toMatchObject({
      type: "feature",
      title: "Export to CSV",
      description: "For reports",
      category: "Billing",
      platform: "web",
    });
    expect($(".done h3")!.textContent).toBe("Thanks, we got it");

    ($$(".secondary")[0] as HTMLButtonElement).click();
    expect($<HTMLInputElement>('input[name="title"]')!.value).toBe("");

    function $$(sel: string) {
      return Array.from(w.host.shadowRoot!.querySelectorAll(sel));
    }
  });

  it("shows 'Saved for later' when offline", async () => {
    submitStatus = 0;
    const { w, $ } = await mounted();
    w.open();
    type($<HTMLInputElement>('input[name="title"]')!, "Offline bug");
    $<HTMLFormElement>("form")!.requestSubmit();
    await vi.waitFor(() => expect($(".done")).not.toBeNull());
    expect($(".done h3")!.textContent).toBe("Saved for later");
  });

  it("shows an inline error and keeps the form on failure", async () => {
    submitStatus = 401;
    const { w, $ } = await mounted();
    w.open();
    type($<HTMLInputElement>('input[name="title"]')!, "Broken key");
    $<HTMLFormElement>("form")!.requestSubmit();
    await vi.waitFor(() => expect($(".alert")).not.toBeNull());
    expect($(".alert")!.textContent).toContain("isn't set up correctly");
    expect($<HTMLInputElement>('input[name="title"]')!.value).toBe("Broken key");
  });

  it("adds screenshots up to the config limit and removes them", async () => {
    const { w, $, $$ } = await mounted();
    w.open();
    const png = () => new File(["x"], "a.png", { type: "image/png" });
    w["addFiles"]([png(), png(), png(), new File(["t"], "a.txt", { type: "text/plain" })]);
    expect($$(".shot")).toHaveLength(2);
    expect($(".add-shot")).toBeNull();
    ($(".shot button") as HTMLButtonElement).click();
    expect($$(".shot")).toHaveLength(1);
    expect($(".add-shot")).not.toBeNull();
  });

  it("closes on Escape and restores the launcher", async () => {
    const { w, $ } = await mounted();
    w.open();
    $(".panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(w.opened).toBe(false);
    expect($(".panel")).toBeNull();
    expect($<HTMLButtonElement>(".launcher")!.hidden).toBe(false);
  });

  it("applies the theme and derives accent colours from primaryColor", async () => {
    const { w } = await mounted({ theme: "dark", primaryColor: "#ff0000" });
    expect(w.host.getAttribute("data-theme")).toBe("dark");
    const css = w.host.shadowRoot!.querySelector("style")!.textContent!;
    expect(css).toContain(":host { --fos-primary: #ff0000;");
    expect(css).toMatch(/:host\(\[data-theme="dark"\]\) \{ --fos-primary: #[0-9a-f]{6}; --fos-on-primary: #[0-9a-f]{6}; --fos-primary-light: rgba\(/);
  });

  it("warns and keeps the default accent for an unreadable primaryColor", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { w } = await mounted({ primaryColor: "not-a-colour" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('primaryColor "not-a-colour"'));
    expect(w.host.shadowRoot!.querySelector("style")!.textContent!).not.toContain(":host { --fos-primary:");
    warn.mockRestore();
  });
});

describe("FeedbackOS.open", () => {
  it("mounts lazily and opens even with widget:false", async () => {
    FeedbackOS.init({
      publishableKey: KEY,
      fetch: fetchMock as unknown as typeof fetch,
      storage: new MemoryStore(),
      autoFlush: false,
      widget: false,
    });
    expect(document.querySelector("feedbackos-widget")).toBeNull();
    FeedbackOS.open({ type: "feature" });
    await flush();
    const host = document.querySelector("feedbackos-widget")!;
    expect(host.shadowRoot!.querySelector(".panel")).not.toBeNull();
    expect(FeedbackOS.isOpen).toBe(true);
    expect((host.shadowRoot!.querySelector(".launcher") as HTMLButtonElement).hidden).toBe(true);
    FeedbackOS.close();
    expect(FeedbackOS.isOpen).toBe(false);
    FeedbackOS.reset();
    expect(document.querySelector("feedbackos-widget")).toBeNull();
  });
});

describe("Panel size", () => {
  it("toggles fill from the header and keeps it across open/close", async () => {
    const { w, $ } = await mounted();
    w.open();
    const btn = $<HTMLButtonElement>('[data-key="size"]')!;
    expect($(".panel")!.classList.contains("fill")).toBe(false);
    expect(btn.getAttribute("aria-label")).toBe("Expand");
    btn.click();
    expect($(".panel")!.classList.contains("fill")).toBe(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.getAttribute("aria-label")).toBe("Shrink");
    w.close();
    w.openHome();
    expect($(".panel")!.classList.contains("fill")).toBe(true);
    expect(w.panelSize).toBe("fill");
  });

  it("opens filled with size: fill and hides the toggle with expandable: false", async () => {
    const { w, $ } = await mounted({ size: "fill", expandable: false });
    w.open();
    expect($(".panel")!.classList.contains("fill")).toBe(true);
    expect($('[data-key="size"]')).toBeNull();
    w.setSize("default");
    expect($(".panel")!.classList.contains("fill")).toBe(false);
  });

  it("FeedbackOS.setSize works before and while open, without a launcher", async () => {
    FeedbackOS.init({
      publishableKey: KEY,
      fetch: fetchMock as unknown as typeof fetch,
      storage: new MemoryStore(),
      autoFlush: false,
      widget: { launcher: false },
    });
    FeedbackOS.setSize("fill");
    expect(FeedbackOS.size).toBe("fill");
    FeedbackOS.openBoard();
    await flush();
    const panel = document.querySelector("feedbackos-widget")!.shadowRoot!.querySelector(".panel")!;
    expect(panel.classList.contains("fill")).toBe(true);
    FeedbackOS.setSize("default");
    expect(panel.classList.contains("fill")).toBe(false);
  });
});

describe("My requests side by side", () => {
  const OTHER = { ...MY_ITEM, id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", title: "Older", has_unread: false, last_activity_at: "2026-11-19T12:00:00Z" };

  it("shows the list beside the newest conversation when filled", async () => {
    myItems = [{ ...MY_ITEM }, OTHER];
    const { w, $, $$ } = await mounted({ size: "fill" });
    w.openHome("requests");
    expect($(".home")!.classList.contains("split")).toBe(true);
    await vi.waitFor(() => expect($$(".req-detail .msg")).toHaveLength(1));
    expect($(".req-side .row[aria-current=true] .row-title")!.textContent).toBe("Checkout hangs");
    expect($(".req-side .row-chevron")).toBeNull();
    expect($(".req-side-footer .new-request")).not.toBeNull();
    expect(w.currentView).toBe("home");
    expect($(".back")!.hidden).toBe(true);
  });

  it("selects a row in place instead of pushing", async () => {
    myItems = [{ ...MY_ITEM }, OTHER];
    const { w, $, $$ } = await mounted({ size: "fill" });
    w.openHome("requests");
    await vi.waitFor(() => expect($$(".req-side .row")).toHaveLength(2));
    ($$(".req-side .row")[1] as HTMLButtonElement).click();
    expect(w.currentView).toBe("home");
    expect($(".req-side .row[aria-current=true] .row-title")!.textContent).toBe("Older");
    // Requests resolve auth headers first, so the fetch starts a microtask later.
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith(`/me/items/${OTHER.id}`))).toBe(true),
    );
  });

  it("shows the list in the sidebar when expanding from the popup", async () => {
    myItems = [{ ...MY_ITEM }, OTHER];
    const { w, $, $$ } = await mounted();
    w.openHome("requests");
    await vi.waitFor(() => expect($$(".row")).toHaveLength(2));
    w.setSize("fill");
    expect($$(".req-side .row")).toHaveLength(2);
    await vi.waitFor(() => expect($$(".req-detail .msg")).toHaveLength(1));
    expect($(".req-side .row[aria-current=true] .row-title")!.textContent).toBe("Checkout hangs");
  });

  it("shrinks back to the list when the conversation was only shown by default", async () => {
    myItems = [{ ...MY_ITEM }, OTHER];
    const { w, $, $$ } = await mounted();
    w.openHome("requests");
    await vi.waitFor(() => expect($$(".row")).toHaveLength(2));
    w.setSize("fill");
    await vi.waitFor(() => expect($$(".req-detail .msg")).toHaveLength(1));
    w.setSize("default");
    expect(w.currentView).toBe("home");
    expect($(".back")!.hidden).toBe(true);
    expect($$(".row")).toHaveLength(2);
    expect($(".row[aria-current]")).toBeNull();
    expect($(".req-split")).toBeNull();
  });

  it("keeps a conversation the user opened when shrinking and expanding", async () => {
    myItems = [{ ...MY_ITEM }, OTHER];
    const { w, $, $$ } = await mounted({ size: "fill" });
    w.openHome("requests");
    await vi.waitFor(() => expect($$(".req-side .row")).toHaveLength(2));
    ($$(".req-side .row")[1] as HTMLButtonElement).click();
    w.setSize("default");
    expect(w.currentView).toBe("thread");
    expect($(".back")!.hidden).toBe(false);
    w.setSize("fill");
    expect(w.currentView).toBe("home");
    expect($(".home")!.classList.contains("split")).toBe(true);
    await vi.waitFor(() => expect($$(".req-side .row")).toHaveLength(2));
    expect($(".req-side .row[aria-current=true] .row-title")!.textContent).toBe("Older");
  });

  it("openThread selects the conversation in the split view", async () => {
    myItems = [{ ...MY_ITEM }, OTHER];
    const { w, $, $$ } = await mounted({ size: "fill" });
    w.openThread(OTHER.id);
    expect(w.currentView).toBe("home");
    await vi.waitFor(() => expect($$(".req-side .row")).toHaveLength(2));
    expect($(".req-side .row[aria-current=true] .row-title")!.textContent).toBe("Older");
  });

  it("stays a plain list when not filled", async () => {
    const { w, $ } = await mounted();
    w.openHome("requests");
    await vi.waitFor(() => expect($(".row")).not.toBeNull());
    expect($(".req-split")).toBeNull();
    $<HTMLButtonElement>(".row")!.click();
    expect(w.currentView).toBe("thread");
  });
});

describe("Opening from code without a launcher", () => {
  it("waits for <body> when open() runs before it exists", async () => {
    const body = document.body;
    const client = makeClient();
    const w = new FeedbackWidget(client, { launcher: false });
    Object.defineProperty(document, "body", { configurable: true, get: () => null });
    try {
      w.open();
      expect(w.opened).toBe(true);
      expect(w.host.isConnected).toBe(false);
    } finally {
      delete (document as unknown as { body?: unknown }).body;
    }
    expect(document.body).toBe(body);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    await flush();
    expect(w.host.isConnected).toBe(true);
    expect(w.host.shadowRoot!.querySelector(".panel")).not.toBeNull();
    w.destroy();
  });
});

describe("Drop-in screens", () => {
  const calls = (pathEnd: string, method = "GET") =>
    fetchMock.mock.calls.filter(
      ([u, i]) => new URL(u).pathname.endsWith(pathEnd) && ((i as RequestInit | undefined)?.method ?? "GET") === method,
    ).length;

  it("opens My requests from the launcher and hides the tab bar when it is the only tab", async () => {
    const { w, $, $$, client } = await mounted();
    const opened = vi.fn();
    client.events.on("open", opened);
    $<HTMLButtonElement>(".launcher")!.click();
    expect(w.currentView).toBe("home");
    expect($(".title")!.textContent).toBe("Feedback");
    expect($<HTMLElement>(".tabs")!.hidden).toBe(true);
    await vi.waitFor(() => expect($$(".row")).toHaveLength(1));
    expect($(".row-title")!.textContent).toBe("Checkout hangs");
    expect($(".row .chip")!.textContent).toBe("Planned");
    expect($(".unread-label")!.textContent).toBe("New reply");
    expect(opened).toHaveBeenCalledWith({ view: "home", tab: "requests" });
  });

  it("shows Board and Roadmap tabs when the app enables them, and votes", async () => {
    config = { ...CONFIG, board: { enabled: true }, roadmap: { enabled: true } };
    myItems = []; // no unread, so it starts on the Board
    const { w, $, $$ } = await mounted();
    w.openHome();
    expect($$("[role=tab]").map((t) => t.textContent)).toEqual(["Board", "Roadmap", "My requests"]);
    expect($('[role=tab][aria-selected="true"]')!.textContent).toBe("Board");
    await vi.waitFor(() => expect($$(".card")).toHaveLength(1));
    expect($(".tag-mine")!.textContent).toBe("Yours");
    const vote = $<HTMLButtonElement>(".vote")!;
    vote.focus();
    vote.click();
    expect($(".vote")!.getAttribute("aria-pressed")).toBe("true"); // optimistic
    await vi.waitFor(() => expect($(".vote span")!.textContent).toBe("5"));
    expect(w.host.shadowRoot!.activeElement).toBe($(".vote")); // focus kept across re-render

    ($('[data-tab="roadmap"]') as HTMLButtonElement).click();
    await vi.waitFor(() => expect($$(".column")).toHaveLength(3));
    expect($$(".column-title").map((h) => h.textContent)).toEqual(["Planned1", "In progress0", "Shipped0"]);

    // Arrow keys move between tabs.
    $('[data-tab="roadmap"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect($('[role=tab][aria-selected="true"]')!.textContent).toContain("My requests");
  });

  it("starts on My requests when there are unread replies", async () => {
    config = { ...CONFIG, board: { enabled: true }, roadmap: { enabled: true } };
    const { w, $ } = await mounted();
    await vi.waitFor(() => expect($<HTMLElement>(".launcher-badge")!.hidden).toBe(false));
    w.openHome();
    expect($('[role=tab][aria-selected="true"]')!.textContent).toContain("My requests");
    expect($(".tab-badge")!.textContent).toBe("1");
  });

  it("opens a thread, shows the conversation and goes back to the list", async () => {
    const { w, $, $$ } = await mounted();
    w.openHome("requests");
    await vi.waitFor(() => expect($(".row")).not.toBeNull());
    const row = $<HTMLButtonElement>(".row")!;
    row.focus();
    row.click();
    expect(w.currentView).toBe("thread");
    expect($(".title")!.textContent).toBe("Your request");
    expect($<HTMLButtonElement>(".back")!.hidden).toBe(false);
    await vi.waitFor(() => expect($$(".msg")).toHaveLength(1));
    expect($(".msg.team .bubble")!.textContent).toBe("Looking into it");
    expect($(".event")!.textContent).toContain("Status changed to Planned");
    expect($('.step[aria-current="step"]')!.textContent).toBe("Planned");
    expect($(".thread-desc")!.textContent).toBe("It spins forever");
    await vi.waitFor(() => expect(calls(`/me/items/${ITEM}/read`, "POST")).toBe(1));

    $<HTMLButtonElement>(".back")!.click();
    expect(w.currentView).toBe("home");
    expect($<HTMLButtonElement>(".back")!.hidden).toBe(true);
    expect(w.host.shadowRoot!.activeElement).toBe($(".row")); // focus returns to the row
    await vi.waitFor(() => expect($(".unread-label")).toBeNull()); // list refreshed, now read
  });

  it("sends a reply with Enter and clears the composer", async () => {
    const { w, $, $$ } = await mounted();
    w.openThread(ITEM);
    await vi.waitFor(() => expect($$(".msg")).toHaveLength(1));
    const input = $<HTMLTextAreaElement>('textarea[name="reply"]')!;
    expect($<HTMLButtonElement>(".send")!.disabled).toBe(true);
    type(input, "Still broken on Safari");
    expect($<HTMLButtonElement>(".send")!.disabled).toBe(false);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect($$(".msg.me")).toHaveLength(1));
    expect($(".msg.me .bubble")!.textContent).toBe("Still broken on Safari");
    expect(input.value).toBe("");
    // Shift+Enter does not send.
    type(input, "line one");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
    await flush();
    expect(calls(`/me/items/${ITEM}/replies`, "POST")).toBe(1);
  });

  it("keeps the composer draft and focus when a live reply refreshes the thread", async () => {
    const { w, $, $$, client } = await mounted();
    w.openThread(ITEM);
    await vi.waitFor(() => expect($$(".msg")).toHaveLength(1));
    const input = $<HTMLTextAreaElement>('textarea[name="reply"]')!;
    input.focus();
    type(input, "half-written");
    replies = [...replies, { id: "r9", author: "developer", body: "Fixed in 2.1", created_at: "2026-11-22T10:00:00Z" }];
    client.events.emit("reply", { itemId: ITEM, replyId: "r9", authorName: null, preview: "Fixed", createdAt: "" });
    await vi.waitFor(() => expect($$(".msg")).toHaveLength(2));
    expect($<HTMLTextAreaElement>('textarea[name="reply"]')).toBe(input);
    expect(input.value).toBe("half-written");
    expect(w.host.shadowRoot!.activeElement).toBe(input);
  });

  it("updates the launcher badge from the unread count", async () => {
    const { $, client } = await mounted();
    client.events.emit("unreadCount", { count: 3 });
    const badge = $<HTMLElement>(".launcher-badge")!;
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("3");
    expect($(".launcher")!.getAttribute("aria-label")).toBe("Feedback, 3 unread");
    client.events.emit("unreadCount", { count: 0 });
    expect(badge.hidden).toBe(true);
    expect($(".launcher")!.hasAttribute("aria-label")).toBe(false);
  });

  it("goes from the success screen to My requests", async () => {
    const { w, $ } = await mounted();
    w.open();
    type($<HTMLInputElement>('input[name="title"]')!, "New bug");
    $<HTMLFormElement>("form")!.requestSubmit();
    await vi.waitFor(() => expect($(".done")).not.toBeNull());
    expect($(".done .submit")!.textContent).toBe("Back to app");
    $<HTMLButtonElement>(".link")!.click();
    expect(w.currentView).toBe("home");
    await vi.waitFor(() => expect($(".row")).not.toBeNull());
  });

  it("opens the form from home and returns with Done", async () => {
    const { w, $ } = await mounted();
    w.openHome();
    $<HTMLButtonElement>(".new-request")!.click();
    expect(w.currentView).toBe("form");
    type($<HTMLInputElement>('input[name="title"]')!, "Another bug");
    $<HTMLFormElement>("form")!.requestSubmit();
    await vi.waitFor(() => expect($(".done")).not.toBeNull());
    $<HTMLButtonElement>(".done .submit")!.click(); // "Done" pops back
    expect(w.currentView).toBe("home");
  });

  it("closes on Escape from a thread and stops live refreshes", async () => {
    const { w, $, $$, client } = await mounted();
    w.openThread(ITEM);
    await vi.waitFor(() => expect($$(".msg")).toHaveLength(1));
    $(".panel")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(w.opened).toBe(false);
    const before = calls(`/me/items/${ITEM}`);
    client.events.emit("reply", { itemId: ITEM, replyId: "r", authorName: null, preview: "", createdAt: "" });
    await flush();
    expect(calls(`/me/items/${ITEM}`)).toBe(before);
  });

  it("exposes the screens and controllers on FeedbackOS", async () => {
    FeedbackOS.init({
      publishableKey: KEY,
      fetch: fetchMock as unknown as typeof fetch,
      storage: new MemoryStore(),
      autoFlush: false,
      widget: { launcher: false },
    });
    FeedbackOS.openThread(ITEM);
    await flush();
    const root = document.querySelector("feedbackos-widget")!.shadowRoot!;
    expect(root.querySelector(".title")!.textContent).toBe("Your request");
    FeedbackOS.openMyFeedback();
    expect(root.querySelector(".title")!.textContent).toBe("Feedback");
    FeedbackOS.close();

    const threads = FeedbackOS.createThreadsController();
    await threads.loadMyItems();
    expect(threads.getState().items).toHaveLength(1);
    threads.dispose();
    expect(FeedbackOS.pendingCount()).toBe(0);
  });
});

describe("shipped fixes and voted requests", () => {
  const shipped = (over: Record<string, unknown>) => {
    myItems = [{ ...MY_ITEM, status: "shipped", ...over } as typeof MY_ITEM];
    replies = [];
  };
  const open = async () => {
    const m = await mounted();
    m.w.openThread(ITEM);
    await vi.waitFor(() => expect(m.$(".thread-title")).not.toBeNull());
    return m;
  };

  it("fix ready: names the version and links to the store", async () => {
    const store_url = "https://apps.apple.com/app/id1234567890";
    shipped({ fix: { state: "ready", version: "2.4.1", platform: "ios", store_url } });
    const { $ } = await open();
    expect($(".fix-card.is-ready")!.textContent).toContain("Fix ready in 2.4.1");
    const link = $<HTMLAnchorElement>(".fix-update")!;
    expect(link.getAttribute("href")).toBe(store_url);
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("no button without a store page, or with an unsafe one", async () => {
    shipped({ fix: { state: "ready", version: "2.4.1", platform: "ios", store_url: "javascript:alert(1)" } });
    const { $ } = await open();
    expect($(".fix-card")).not.toBeNull();
    expect($(".fix-update")).toBeNull();
  });

  it("available: says so, and the reporter can still reply", async () => {
    shipped({ relation: "submitted", fix: { state: "available", version: null, platform: "web", store_url: null } });
    const { $ } = await open();
    expect($(".fix-card.is-available")!.textContent).toContain("Available to you");
    expect($<HTMLFormElement>(".composer")!.hidden).toBe(false);
  });

  it("voted requests say so and have no reply box", async () => {
    shipped({ type: "feature", relation: "voted", fix: null });
    const { $ } = await open();
    expect($(".thread-card")!.textContent).toContain("You voted");
    expect($(".fix-card")).toBeNull();
    expect($<HTMLFormElement>(".composer")!.hidden).toBe(true);
  });

  it("the list labels voted requests and fixes", async () => {
    shipped({ relation: "voted", has_unread: false, fix: { state: "ready", version: "2.4.1", platform: "ios", store_url: null } });
    const { w, $ } = await mounted();
    w.openHome("requests");
    await vi.waitFor(() => expect($(".row-meta")).not.toBeNull());
    expect($(".row-meta")!.textContent).toMatch(/You voted.*Fix ready in 2\.4\.1/);
  });
});
