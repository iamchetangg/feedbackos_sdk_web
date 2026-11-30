import type { FeedbackType } from "../../core/types";
import { ICONS, el, friendlyError, text } from "../dom";
import type { View, ViewContext } from "./types";

type Status = { kind: "form"; error?: string } | { kind: "sending" } | { kind: "done"; queued: boolean };

interface Shot {
  file: Blob;
  url: string;
}

/** Form contents. Owned by the widget so a draft survives closing the panel. */
export class FormDraft {
  type: FeedbackType;
  title = "";
  description = "";
  category = "";
  shots: Shot[] = [];
  status: Status = { kind: "form" };

  constructor(readonly defaultType: FeedbackType) {
    this.type = defaultType;
  }

  clearShots(): void {
    for (const s of this.shots) URL.revokeObjectURL(s.url);
    this.shots = [];
  }

  reset(): void {
    this.title = "";
    this.description = "";
    this.category = "";
    this.clearShots();
    this.type = this.defaultType;
    this.status = { kind: "form" };
  }
}

const COPY = {
  bug: { card: "Report bug", hint: "Something isn't working", placeholder: "What went wrong?", submit: "Send report" },
  feature: { card: "Idea or request", hint: "Suggest an improvement", placeholder: "What would you like to see?", submit: "Send request" },
} as const;

export class FormView implements View {
  readonly element = el("div", { class: "view" });
  private destroyed = false;

  constructor(
    private readonly ctx: ViewContext,
    private readonly draft: FormDraft,
    private readonly showCategory: boolean,
  ) {
    this.render();
  }

  get title(): string {
    return this.draft.status.kind === "done" ? "Feedback" : "Send feedback";
  }

  setType(t: FeedbackType, focus = true): void {
    if (this.draft.type === t) return;
    this.draft.type = t;
    this.render();
    if (focus) (this.element.querySelector(`[data-type="${t}"]`) as HTMLElement | null)?.focus();
  }

  focusFirst(): void {
    const target =
      (this.element.querySelector('input[name="title"]') as HTMLElement | null) ??
      (this.element.querySelector(".submit") as HTMLElement | null);
    target?.focus();
  }

  configChanged(): void {
    if (this.draft.status.kind === "form") this.render();
  }

  acceptsFiles(): boolean {
    return this.draft.status.kind === "form";
  }

  addFiles(files: Blob[]): void {
    const images = files.filter((f) => f.type.startsWith("image/"));
    const room = this.maxShots() - this.draft.shots.length;
    if (!images.length || room <= 0 || this.draft.status.kind !== "form") return;
    for (const file of images.slice(0, room)) {
      this.draft.shots.push({ file, url: URL.createObjectURL(file) });
    }
    this.draft.status = { kind: "form" };
    this.render();
  }

  destroy(): void {
    this.destroyed = true;
    if (this.draft.status.kind === "done") this.draft.reset();
  }

  // ── Rendering ──────────────────────────────────────────────────────────

  private maxShots() {
    return this.ctx.config()?.limits.max_screenshots ?? 3;
  }

  private render(): void {
    this.element.replaceChildren(this.draft.status.kind === "done" ? this.renderDone(this.draft.status.queued) : this.renderForm());
    this.ctx.refreshHeader();
  }

  private renderForm(): HTMLElement {
    const d = this.draft;
    const ids = this.ctx.ids;
    const sending = d.status.kind === "sending";
    const form = el("form", { class: "body", novalidate: "" }) as HTMLFormElement;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.submit();
    });

    // Type
    const types = el("div", { class: "types", role: "radiogroup", "aria-label": "Feedback type" });
    for (const t of ["bug", "feature"] as const) {
      const checked = d.type === t;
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
    const titleLabel = el("label", { for: `${ids}-t` });
    titleLabel.textContent = "Title";
    const title = el("input", {
      id: `${ids}-t`,
      name: "title",
      type: "text",
      maxlength: "200",
      required: "",
      autocomplete: "off",
      placeholder: COPY[d.type].placeholder,
    }) as HTMLInputElement;
    title.value = d.title;
    titleField.append(titleLabel, title);
    form.append(titleField);

    // Details
    const descField = el("div", { class: "field" });
    const descLabel = el("label", { for: `${ids}-d` });
    descLabel.append("Details ", text("span", "(Optional)", "optional"));
    const desc = el("textarea", {
      id: `${ids}-d`,
      name: "description",
      maxlength: "5000",
      placeholder: d.type === "bug" ? "Steps to reproduce, what you expected…" : "Why would this help you?",
    }) as HTMLTextAreaElement;
    desc.value = d.description;
    desc.addEventListener("input", () => (d.description = desc.value));
    descField.append(descLabel, desc);
    form.append(descField);

    // Category
    const categories = this.ctx.config()?.categories ?? [];
    if (this.showCategory && categories.length) {
      const catField = el("div", { class: "field" });
      const catLabel = el("label", { for: `${ids}-c` });
      catLabel.append("Category ", text("span", "(Optional)", "optional"));
      const select = el("select", { id: `${ids}-c`, name: "category" }) as HTMLSelectElement;
      for (const [label, value] of [["Choose a category", ""], ...categories.map((c) => [c, c])]) {
        const option = document.createElement("option");
        option.value = value!;
        option.textContent = label!;
        select.append(option);
      }
      select.value = d.category;
      select.addEventListener("change", () => (d.category = select.value));
      catField.append(catLabel, select);
      form.append(catField);
    }

    // Screenshots
    const shotField = el("div", { class: "field" });
    shotField.append(text("span", "Screenshots", "label"));
    const shots = el("div", { class: "shots" });
    d.shots.forEach((s, i) => {
      const item = el("div", { class: "shot" });
      const img = el("img", { src: s.url, alt: `Screenshot ${i + 1}` });
      const rm = el("button", { type: "button", "aria-label": `Remove screenshot ${i + 1}` });
      rm.innerHTML = ICONS.close;
      rm.addEventListener("click", () => this.removeShot(i));
      item.append(img, rm);
      shots.append(item);
    });
    if (d.shots.length < this.maxShots()) {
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

    if (d.status.kind === "form" && d.status.error) {
      const alert = el("div", { class: "alert", role: "alert" });
      alert.textContent = d.status.error;
      form.append(alert);
    }

    const submit = el("button", { type: "submit", class: "submit" }) as HTMLButtonElement;
    submit.textContent = sending ? "Sending…" : COPY[d.type].submit;
    const sync = () => (submit.disabled = sending || d.title.trim().length < 3);
    title.addEventListener("input", () => {
      d.title = title.value;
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
        : "We read every report. You'll hear back in My requests if we reply.",
    );
    const nested = this.ctx.canGoBack();
    const done = el("button", { type: "button", class: "submit" });
    done.textContent = nested ? "Done" : "Back to app";
    done.addEventListener("click", () => (nested ? this.ctx.back() : this.ctx.close()));
    const another = el("button", { type: "button", class: "secondary" });
    another.textContent = "Send another";
    another.addEventListener("click", () => {
      this.draft.reset();
      this.render();
      this.focusFirst();
    });
    body.append(badge, h3, p, done, another);
    if (!queued) {
      const mine = el("button", { type: "button", class: "link" });
      mine.textContent = "View my requests";
      mine.addEventListener("click", () => this.ctx.reset([{ view: "home", tab: "requests" }]));
      body.append(mine);
    }
    return body;
  }

  // ── Behaviour ──────────────────────────────────────────────────────────

  private removeShot(i: number) {
    const [s] = this.draft.shots.splice(i, 1);
    if (s) URL.revokeObjectURL(s.url);
    this.render();
    (this.element.querySelector(".add-shot") as HTMLElement | null)?.focus();
  }

  private async submit(): Promise<void> {
    const d = this.draft;
    if (d.status.kind === "sending" || d.title.trim().length < 3) return;
    d.status = { kind: "sending" };
    this.render();
    try {
      const res = await this.ctx.client.submitFeedback({
        type: d.type,
        title: d.title,
        description: d.description,
        category: d.category || undefined,
        screenshots: d.shots.map((s) => s.file),
      });
      d.status = { kind: "done", queued: res.status === "queued" };
    } catch (err) {
      d.status = { kind: "form", error: friendlyError(err) };
    }
    if (this.destroyed) {
      if (d.status.kind === "done") d.reset();
      return;
    }
    this.render();
    (this.element.querySelector(".submit") as HTMLElement | null)?.focus();
  }
}
