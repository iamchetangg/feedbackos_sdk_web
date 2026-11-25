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

let submitBody: Record<string, unknown> | null;
let submitStatus: number;
let config: typeof CONFIG;

const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
  const path = new URL(input).pathname;
  if (path.startsWith("/v1/sdk/config/")) return json(200, config);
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

  it("opens a dialog with type cards and categories", async () => {
    const { w, $, $$ } = await mounted();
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

  it("applies theme and colour overrides", async () => {
    const { w } = await mounted({ theme: "dark", primaryColor: "#ff0000" });
    expect(w.host.getAttribute("data-theme")).toBe("dark");
    expect(w.host.style.getPropertyValue("--fos-primary")).toBe("#ff0000");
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
