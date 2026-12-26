import type { ThreadsController, ThreadsState } from "../../controllers/threads";
import type { FixInfo, Thread, ThreadEvent, ThreadReply } from "../../core/types";
import { ICONS, el, friendlyError, messageTime, shortDate, statusChip, statusLabel, text } from "../dom";
import { placeholder } from "./board";
import type { View, ViewContext } from "./types";

const STAGES = ["open", "planned", "in_progress", "shipped"] as const;
const MAX_COMPOSER_PX = 120;

type Entry = { at: number; reply: ThreadReply } | { at: number; event: ThreadEvent };

function timeline(t: Thread): Entry[] {
  const at = (iso: string) => Date.parse(iso) || 0;
  return [
    ...t.replies.map((reply) => ({ at: at(reply.created_at), reply })),
    ...t.events.map((event) => ({ at: at(event.created_at), event })),
  ].sort((a, b) => a.at - b.at);
}

function stepper(status: string): HTMLElement | null {
  const current = STAGES.indexOf(status as (typeof STAGES)[number]);
  if (current < 0) return null; // closed: the chip says it all
  const ol = el("ol", { class: "stepper", "aria-label": `Progress: ${statusLabel(status)}` });
  STAGES.forEach((stage, i) => {
    const li = el("li", { class: `step${i < current ? " is-done" : ""}${i === current ? " is-current" : ""}` });
    if (i === current) li.setAttribute("aria-current", "step");
    li.append(text("span", "", "step-dot"), text("span", statusLabel(stage), "step-label"));
    ol.append(li);
  });
  return ol;
}

/** "Fix ready in 2.4.1" with an Update button, or "Available to you". */
function fixCard(fix: FixInfo): HTMLElement {
  const ready = fix.state === "ready";
  const box = el("div", { class: `fix-card is-${fix.state}` });
  const body = el("div", { class: "fix-body" });
  if (ready) {
    body.append(
      text("strong", fix.version ? `Fix ready in ${fix.version}` : "Fix ready", "fix-title"),
      text("span", "Update the app to get it."),
    );
  } else {
    body.append(
      text("strong", "Available to you", "fix-title"),
      text(
        "span",
        fix.version ? `Fixed in ${fix.version}, which you have.` : "It's live. Reload the page if you don't see it yet.",
      ),
    );
  }
  box.append(body);
  if (ready && fix.store_url?.startsWith("https://")) {
    const a = el("a", { class: "fix-update", href: fix.store_url, target: "_blank", rel: "noopener noreferrer" });
    a.textContent = "Update";
    box.append(a);
  }
  return box;
}

/** One request and its conversation with the team. The Flutter SDK's `ThreadDetailView`. */
export class ThreadView implements View {
  readonly title = "Your request";
  readonly tall = true;
  readonly element = el("div", { class: "view thread" });
  private readonly scroller = el("div", { class: "thread-scroll", tabindex: "-1" });
  private readonly alert = el("div", { class: "alert", role: "alert" });
  private readonly input: HTMLTextAreaElement;
  private readonly sendBtn: HTMLButtonElement;
  private readonly composer: HTMLFormElement;
  private readonly threads: ThreadsController;
  private readonly unsubscribe: () => void;
  private rendered: { thread: Thread | null; status: string } = { thread: null, status: "" };
  private sendFailed = false;
  private stickToBottom = true;

  constructor(
    private readonly ctx: ViewContext,
    readonly itemId: string,
    pollingIntervalMs?: number,
  ) {
    this.threads = ctx.threads();

    this.composer = el("form", { class: "composer", novalidate: "" }) as HTMLFormElement;
    this.input = el("textarea", {
      name: "reply",
      rows: "1",
      maxlength: "5000",
      placeholder: "Reply to the team…",
      "aria-label": "Reply to the team",
    }) as HTMLTextAreaElement;
    this.sendBtn = el("button", { type: "submit", class: "send", "aria-label": "Send reply" }) as HTMLButtonElement;
    this.sendBtn.innerHTML = ICONS.send;
    this.alert.hidden = true;
    const row = el("div", { class: "composer-row" });
    row.append(this.input, this.sendBtn);
    this.composer.append(this.alert, row);

    this.input.addEventListener("input", () => {
      this.grow();
      this.sendFailed = false; // editing dismisses the send error
      this.syncComposer(this.threads.getState());
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void this.send();
      }
    });
    this.composer.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.send();
    });
    this.scroller.addEventListener("scroll", () => {
      const s = this.scroller;
      this.stickToBottom = s.scrollHeight - s.scrollTop - s.clientHeight < 48;
    });

    this.element.append(this.scroller, this.composer);
    this.unsubscribe = this.threads.subscribe((s) => this.render(s));
    this.render(this.threads.getState());

    void this.threads.openThread(itemId);
    this.threads.watch(itemId, { pollingIntervalMs });
    ctx.client.events.emit("threadOpened", { itemId });
  }

  focusFirst(): void {
    (this.composer.hidden ? this.scroller : this.input).focus();
  }

  resume(): void {
    this.threads.watch(this.itemId);
  }

  destroy(): void {
    this.unsubscribe();
    if (this.threads.getState().threadId === this.itemId) this.threads.closeThread();
  }

  private render(s: ThreadsState): void {
    const thread = s.threadId === this.itemId ? s.thread : null;
    if (thread !== this.rendered.thread || s.threadStatus !== this.rendered.status) {
      const firstContent = this.rendered.thread === null && thread !== null;
      this.rendered = { thread, status: s.threadStatus };
      this.renderTranscript(thread, s);
      if (firstContent || this.stickToBottom) this.scrollToBottom();
    }
    this.syncComposer(s);
  }

  private renderTranscript(thread: Thread | null, s: ThreadsState): void {
    if (!thread) {
      this.scroller.replaceChildren(
        s.threadStatus === "error"
          ? placeholder(friendlyError(s.error), { error: true, retry: () => void this.threads.openThread(this.itemId) })
          : placeholder("Loading…"),
      );
      return;
    }

    const card = el("div", { class: "thread-card" });
    const top = el("div", { class: "row-top" });
    top.append(text("h3", thread.title, "thread-title"), statusChip(thread.status));
    card.append(top);
    if (thread.description) card.append(text("p", thread.description, "thread-desc"));
    card.append(
      text(
        "p",
        thread.relation === "voted"
          ? `Feature request · You voted · Requested ${shortDate(thread.created_at)}`
          : `${thread.type === "bug" ? "Bug report" : "Feature request"} · Sent ${shortDate(thread.created_at)}`,
        "muted small",
      ),
    );
    if (thread.fix) card.append(fixCard(thread.fix));
    const steps = stepper(thread.status);
    if (steps) card.append(steps);

    const log = el("div", { class: "messages", role: "log", "aria-live": "polite", "aria-label": thread.relation === "voted" ? "Updates" : "Conversation" });
    const entries = timeline(thread);
    if (!entries.length) {
      log.append(text("p", "No replies yet. The team will answer here.", "muted small center"));
    }
    for (const e of entries) {
      if ("reply" in e) {
        const mine = e.reply.author === "me";
        const msg = el("div", { class: `msg ${mine ? "me" : "team"}` });
        const bubble = el("div", { class: "bubble" });
        bubble.textContent = e.reply.body;
        const meta = el("div", { class: "msg-meta" });
        const time = el("time", { datetime: e.reply.created_at });
        time.textContent = messageTime(e.reply.created_at);
        meta.append(mine ? "You" : "Team", " · ", time);
        msg.append(bubble, meta);
        log.append(msg);
      } else {
        const to = e.event.to_status;
        log.append(
          text("div", `${to ? `Status changed to ${statusLabel(to)}` : "Status changed"} · ${shortDate(e.event.created_at)}`, "event"),
        );
      }
    }
    this.scroller.replaceChildren(card, log);
  }

  private syncComposer(s: ThreadsState): void {
    const ready = s.threadId === this.itemId && s.thread !== null;
    // Someone else's request that they voted for: there is no conversation to reply to.
    const known = (s.threadId === this.itemId ? s.thread : null) ?? s.items.find((i) => i.id === this.itemId);
    this.composer.hidden = known?.relation === "voted";
    this.input.readOnly = s.isSendingReply;
    this.composer.setAttribute("aria-busy", String(s.isSendingReply));
    this.sendBtn.disabled = !ready || s.isSendingReply || this.input.value.trim().length === 0;
    const showError = this.sendFailed && s.error;
    this.alert.hidden = !showError;
    this.alert.textContent = showError ? friendlyError(s.error) : "";
  }

  private async send(): Promise<void> {
    const body = this.input.value.trim();
    const s = this.threads.getState();
    if (!body || s.isSendingReply || !s.thread) return;
    this.sendFailed = false;
    this.stickToBottom = true;
    const reply = await this.threads.sendReply(body);
    if (reply) {
      // Keep anything typed while sending that isn't part of what was sent.
      if (this.input.value.trim() === body) this.input.value = "";
      this.grow();
      this.scrollToBottom();
    } else {
      this.sendFailed = true;
    }
    this.syncComposer(this.threads.getState());
  }

  private grow(): void {
    this.input.style.height = "auto";
    if (this.input.scrollHeight) this.input.style.height = `${Math.min(this.input.scrollHeight, MAX_COMPOSER_PX)}px`;
  }

  private scrollToBottom(): void {
    this.scroller.scrollTop = this.scroller.scrollHeight;
  }
}
