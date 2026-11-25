import type { FeedbackOSClient } from "../client";
import { FeedbackOSError } from "../core/errors";
import type { FeedbackType, SdkConfig } from "../core/types";
import { STYLES } from "./styles";

export interface WidgetOptions {
  /** Show the floating launcher button (default true). Set false to open only via `FeedbackOS.open()`. */
  launcher?: boolean;
  /** Launcher and panel corner (default "bottom-right"). */
  position?: "bottom-right" | "bottom-left";
  /** Launcher text (default "Feedback"). */
  launcherLabel?: string;
  /** "light", "dark", or "auto" to follow the OS (default "auto"). */
  theme?: "light" | "dark" | "auto";
  /** Override the accent colour, e.g. "#0ea5e9". */
  primaryColor?: string;
  /** Stacking order of the launcher and panel (default 2147483000). */
  zIndex?: number;
  /** Show the category picker when the app has categories (default true). */
  showCategory?: boolean;
  /** Type selected when the form opens (default "bug"). */
  defaultType?: FeedbackType;
  /** Element to mount into (default document.body). */
  container?: HTMLElement;
}

type Status =
  | { kind: "form"; error?: string }
  | { kind: "sending" }
  | { kind: "done"; queued: boolean };

interface Shot {
  file: Blob;
  url: string;
}

const ICONS = {
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  bug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 1 1 6 0v1.1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6.5 13H3M21 13h-3.5M6 7.5 3.5 5M18 7.5 20.5 5M6 17l-2.5 2.5M18 17l2.5 2.5"/></svg>',
  idea: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

const COPY = {
  bug: { card: "Report bug", hint: "Something isn't working", placeholder: "What went wrong?", submit: "Send report" },
  feature: { card: "Idea or request", hint: "Suggest an improvement", placeholder: "What would you like to see?", submit: "Send request" },
} as const;

let uid = 0;

/** Drop-in feedback form rendered in a Shadow DOM so host-page CSS cannot leak in. */
export class FeedbackWidget {
  readonly host: HTMLElement;
  private readonly shadow: ShadowRoot;
  private readonly root: HTMLDivElement;
  private readonly launcherBtn: HTMLButtonElement;
  private readonly opts: Required<Omit<WidgetOptions, "primaryColor" | "container">> &
    Pick<WidgetOptions, "primaryColor" | "container">;
  private config: SdkConfig | null = null;
  private isOpen = false;
  private panel: HTMLElement | null = null;
  private scrim: HTMLElement | null = null;
  private restoreFocus: HTMLElement | null = null;
  private readonly ids = `fos${++uid}`;

  private type: FeedbackType;
  private title = "";
  private description = "";
  private category = "";
  private shots: Shot[] = [];
  private status: Status = { kind: "form" };

  constructor(
    private readonly client: FeedbackOSClient,
    options: WidgetOptions = {},
  ) {
    this.opts = {
      launcher: true,
      position: "bottom-right",
      launcherLabel: "Feedback",
      theme: "auto",
      zIndex: 2147483000,
      showCategory: true,
      defaultType: "bug",
      ...options,
    };
    this.type = this.opts.defaultType;

    this.host = document.createElement("feedbackos-widget");
    this.host.setAttribute("data-theme", this.opts.theme);
    this.shadow = this.host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLES;
    this.root = document.createElement("div");
    this.root.className = "root";
    this.root.style.setProperty("--fos-z", String(this.opts.zIndex));
    if (this.opts.primaryColor) {
      this.host.style.setProperty("--fos-primary", this.opts.primaryColor);
    }
    this.shadow.append(style, this.root);

    this.launcherBtn = document.createElement("button");
    this.launcherBtn.type = "button";
    this.launcherBtn.className = `launcher ${this.posClass()}`;
    this.launcherBtn.setAttribute("aria-haspopup", "dialog");
    this.launcherBtn.innerHTML = `${ICONS.chat}<span></span>`;
    this.launcherBtn.querySelector("span")!.textContent = this.opts.launcherLabel;
    this.launcherBtn.hidden = true;
    this.launcherBtn.addEventListener("click", () => this.open());
    this.root.append(this.launcherBtn);
  }

  /** Adds the widget to the page. The launcher appears once config confirms the app is enabled. */
  async mount(): Promise<void> {
    if (!this.host.isConnected) (this.opts.container ?? document.body).append(this.host);
    try {
      this.config = await this.client.getConfig();
    } catch (err) {
      this.client.log("widget: config unavailable, using defaults", err);
    }
    if (this.config && !this.config.enabled) {
      this.client.log("widget: app is disabled in FeedbackOS, launcher hidden");
      return;
    }
    this.launcherBtn.hidden = !this.opts.launcher || this.isOpen;
  }

  destroy(): void {
    this.close();
    this.clearShots();
    this.host.remove();
  }

  get opened(): boolean {
    return this.isOpen;
  }

  open(opts: { type?: FeedbackType } = {}): void {
    if (this.config && !this.config.enabled) {
      this.client.log("widget: app is disabled in FeedbackOS");
      return;
    }
    if (!this.host.isConnected) void this.mount();
    if (opts.type) this.type = opts.type;
    if (this.isOpen) {
      this.render();
      return;
    }
    this.isOpen = true;
    const active = document.activeElement;
    this.restoreFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    this.launcherBtn.hidden = true;
    this.launcherBtn.setAttribute("aria-expanded", "true");

    this.scrim = document.createElement("div");
    this.scrim.className = "scrim";
    this.scrim.addEventListener("click", () => this.close());

    this.panel = document.createElement("div");
    this.panel.className = `panel ${this.posClass()}`;
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-modal", "true");
    this.panel.setAttribute("aria-labelledby", `${this.ids}-title`);
    this.panel.addEventListener("keydown", (e) => this.onKeydown(e));
    this.panel.addEventListener("paste", (e) => this.onPaste(e));
    this.panel.addEventListener("dragover", (e) => {
      if (this.status.kind !== "form" || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      this.panel?.classList.add("dropping");
    });
    this.panel.addEventListener("dragleave", () => this.panel?.classList.remove("dropping"));
    this.panel.addEventListener("drop", (e) => {
      this.panel?.classList.remove("dropping");
      if (this.status.kind !== "form" || !e.dataTransfer?.files.length) return;
      e.preventDefault();
      this.addFiles(Array.from(e.dataTransfer.files));
    });

    this.root.append(this.scrim, this.panel);
    this.render();
    this.focusFirst();
    this.client.events.emit("open", { type: this.type });
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.panel?.remove();
    this.scrim?.remove();
    this.panel = this.scrim = null;
    this.launcherBtn.setAttribute("aria-expanded", "false");
    const canShowLauncher = this.opts.launcher && !(this.config && !this.config.enabled);
    this.launcherBtn.hidden = !canShowLauncher;
    if (this.status.kind === "done") this.resetForm();
    (this.restoreFocus ?? (canShowLauncher ? this.launcherBtn : null))?.focus();
    this.restoreFocus = null;
    this.client.events.emit("close", {});
  }

  // ── Rendering ──────────────────────────────────────────────────────────

  private posClass() {
    return this.opts.position === "bottom-left" ? "pos-left" : "pos-right";
  }

  private maxShots() {
    return this.config?.limits.max_screenshots ?? 3;
  }

  private render(): void {
    const panel = this.panel;
    if (!panel) return;
    panel.replaceChildren();

    const header = el("div", { class: "header" });
    const h2 = el("h2", { class: "title", id: `${this.ids}-title` });
    h2.textContent = this.status.kind === "done" ? "Feedback" : "Send feedback";
    const closeBtn = el("button", { type: "button", class: "icon-btn", "aria-label": "Close" });
    closeBtn.innerHTML = ICONS.close;
    closeBtn.addEventListener("click", () => this.close());
    header.append(h2, closeBtn);
    panel.append(header);

    panel.append(this.status.kind === "done" ? this.renderDone(this.status.queued) : this.renderForm());
  }

  private renderForm(): HTMLElement {
    const sending = this.status.kind === "sending";
    const form = el("form", { class: "body", novalidate: "" }) as HTMLFormElement;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.submit();
    });

    // Type
    const types = el("div", { class: "types", role: "radiogroup", "aria-label": "Feedback type" });
    for (const t of ["bug", "feature"] as const) {
      const checked = this.type === t;
      const btn = el("button", {
        type: "button",
        class: "type",
        role: "radio",
        "aria-checked": String(checked),
        tabindex: checked ? "0" : "-1",
        "data-type": t,
      });
      btn.innerHTML = t === "bug" ? ICONS.bug : ICONS.idea;
      btn.append(text("strong", COPY[t].card), text("span", COPY[t].hint));
      btn.addEventListener("click", () => this.setType(t));
      btn.addEventListener("keydown", (e) => {
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          this.setType(t === "bug" ? "feature" : "bug");
        }
      });
      types.append(btn);
    }
    form.append(types);

    // Title
    const titleField = el("div", { class: "field" });
    const titleLabel = el("label", { for: `${this.ids}-t` });
    titleLabel.textContent = "Title";
    const title = el("input", {
      id: `${this.ids}-t`,
      name: "title",
      type: "text",
      maxlength: "200",
      required: "",
      autocomplete: "off",
      placeholder: COPY[this.type].placeholder,
    }) as HTMLInputElement;
    title.value = this.title;
    titleField.append(titleLabel, title);
    form.append(titleField);

    // Details
    const descField = el("div", { class: "field" });
    const descLabel = el("label", { for: `${this.ids}-d` });
    descLabel.append("Details ", text("span", "(Optional)", "optional"));
    const desc = el("textarea", {
      id: `${this.ids}-d`,
      name: "description",
      maxlength: "5000",
      placeholder: this.type === "bug" ? "Steps to reproduce, what you expected…" : "Why would this help you?",
    }) as HTMLTextAreaElement;
    desc.value = this.description;
    desc.addEventListener("input", () => (this.description = desc.value));
    descField.append(descLabel, desc);
    form.append(descField);

    // Category
    const categories = this.config?.categories ?? [];
    if (this.opts.showCategory && categories.length) {
      const catField = el("div", { class: "field" });
      const catLabel = el("label", { for: `${this.ids}-c` });
      catLabel.append("Category ", text("span", "(Optional)", "optional"));
      const select = el("select", { id: `${this.ids}-c`, name: "category" }) as HTMLSelectElement;
      for (const [label, value] of [["Choose a category", ""], ...categories.map((c) => [c, c])]) {
        const option = document.createElement("option");
        option.value = value!;
        option.textContent = label!;
        select.append(option);
      }
      select.value = this.category;
      select.addEventListener("change", () => (this.category = select.value));
      catField.append(catLabel, select);
      form.append(catField);
    }

    // Screenshots
    const shotField = el("div", { class: "field" });
    shotField.append(text("span", "Screenshots", "label"));
    const shots = el("div", { class: "shots" });
    this.shots.forEach((s, i) => {
      const item = el("div", { class: "shot" });
      const img = el("img", { src: s.url, alt: `Screenshot ${i + 1}` });
      const rm = el("button", { type: "button", "aria-label": `Remove screenshot ${i + 1}` });
      rm.innerHTML = ICONS.close;
      rm.addEventListener("click", () => this.removeShot(i));
      item.append(img, rm);
      shots.append(item);
    });
    if (this.shots.length < this.maxShots()) {
      const fileInput = el("input", {
        type: "file",
        accept: "image/*",
        multiple: "",
        class: "sr-only",
        tabindex: "-1",
        "aria-hidden": "true",
      }) as HTMLInputElement;
      fileInput.addEventListener("change", () => {
        this.addFiles(Array.from(fileInput.files ?? []));
        fileInput.value = "";
      });
      const add = el("button", { type: "button", class: "add-shot", "aria-label": "Add screenshot" });
      add.innerHTML = ICONS.plus;
      add.append(text("span", "Add"));
      add.addEventListener("click", () => fileInput.click());
      shots.append(add, fileInput);
    }
    shotField.append(shots, text("span", `Up to ${this.maxShots()} images. You can also paste or drop them here.`, "hint"));
    form.append(shotField);

    if (this.status.kind === "form" && this.status.error) {
      const alert = el("div", { class: "alert", role: "alert" });
      alert.textContent = this.status.error;
      form.append(alert);
    }

    const submit = el("button", { type: "submit", class: "submit" }) as HTMLButtonElement;
    submit.textContent = sending ? "Sending…" : COPY[this.type].submit;
    const sync = () => (submit.disabled = sending || this.title.trim().length < 3);
    title.addEventListener("input", () => {
      this.title = title.value;
      sync();
    });
    sync();
    if (sending) form.setAttribute("aria-busy", "true");
    form.append(submit);
    return form;
  }

  private renderDone(queued: boolean): HTMLElement {
    const body = el("div", { class: "body done", role: "status" });
    const badge = el("div", { class: `badge ${queued ? "queued" : "ok"}` });
    badge.innerHTML = queued ? ICONS.clock : ICONS.check;
    const h3 = text("h3", queued ? "Saved for later" : "Thanks, we got it");
    const p = text(
      "p",
      queued
        ? "You seem to be offline. We'll send it automatically when you're back."
        : "We read every report. You'll hear back here if we reply.",
    );
    const done = el("button", { type: "button", class: "submit" });
    done.textContent = "Back to app";
    done.addEventListener("click", () => this.close());
    const another = el("button", { type: "button", class: "secondary" });
    another.textContent = "Send another";
    another.addEventListener("click", () => {
      this.resetForm();
      this.render();
      this.focusFirst();
    });
    body.append(badge, h3, p, done, another);
    return body;
  }

  // ── Behaviour ──────────────────────────────────────────────────────────

  private setType(t: FeedbackType) {
    if (this.type === t) return;
    this.type = t;
    this.render();
    (this.panel?.querySelector(`[data-type="${t}"]`) as HTMLElement | null)?.focus();
  }

  private addFiles(files: Blob[]) {
    const images = files.filter((f) => f.type.startsWith("image/"));
    const room = this.maxShots() - this.shots.length;
    if (!images.length || room <= 0) return;
    for (const file of images.slice(0, room)) {
      this.shots.push({ file, url: URL.createObjectURL(file) });
    }
    if (this.status.kind === "form") this.status = { kind: "form" };
    this.render();
  }

  private removeShot(i: number) {
    const [s] = this.shots.splice(i, 1);
    if (s) URL.revokeObjectURL(s.url);
    this.render();
    (this.panel?.querySelector(".add-shot") as HTMLElement | null)?.focus();
  }

  private clearShots() {
    for (const s of this.shots) URL.revokeObjectURL(s.url);
    this.shots = [];
  }

  private resetForm() {
    this.title = "";
    this.description = "";
    this.category = "";
    this.clearShots();
    this.type = this.opts.defaultType;
    this.status = { kind: "form" };
  }

  private async submit(): Promise<void> {
    if (this.status.kind === "sending" || this.title.trim().length < 3) return;
    this.status = { kind: "sending" };
    this.render();
    try {
      const res = await this.client.submitFeedback({
        type: this.type,
        title: this.title,
        description: this.description,
        category: this.category || undefined,
        screenshots: this.shots.map((s) => s.file),
      });
      this.status = { kind: "done", queued: res.status === "queued" };
    } catch (err) {
      this.status = { kind: "form", error: friendlyError(err) };
    }
    if (!this.isOpen) {
      if (this.status.kind === "done") this.resetForm();
      return;
    }
    this.render();
    (this.panel?.querySelector(".submit") as HTMLElement | null)?.focus();
  }

  private onPaste(e: ClipboardEvent) {
    if (this.status.kind !== "form") return;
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
    ).filter((n) => n.getAttribute("tabindex") !== "-1");
  }

  private focusFirst() {
    const target =
      (this.panel?.querySelector('input[name="title"]') as HTMLElement | null) ??
      (this.panel?.querySelector(".submit") as HTMLElement | null);
    target?.focus();
  }
}

function friendlyError(err: unknown): string {
  if (err instanceof FeedbackOSError) {
    switch (err.code) {
      case "invalid_key":
      case "unauthorized":
        return "Feedback isn't set up correctly for this site.";
      case "subscription_required":
        return "Feedback is temporarily unavailable.";
      case "payload_too_large":
      case "storage_limit_reached":
        return "That screenshot is too large. Try a smaller image.";
      case "invalid_screenshot":
        return "Screenshots must be PNG or JPEG images.";
    }
    return err.message || "Something went wrong. Please try again.";
  }
  return "Something went wrong. Please try again.";
}

function el(tag: string, attrs: Record<string, string> = {}): HTMLElement {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  return node;
}

function text(tag: string, content: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}
