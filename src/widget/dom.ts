import { FeedbackOSError } from "../core/errors";
import type { ItemStatus } from "../core/types";

const svg = (body: string, sw = 2) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  chat: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>', 2.2),
  expand: svg('<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>'),
  shrink: svg('<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>'),
  back: svg('<path d="m15 18-6-6 6-6"/>', 2.2),
  chevron: svg('<path d="m9 18 6-6-6-6"/>'),
  vote: svg('<path d="m6 15 6-6 6 6"/>', 2.4),
  send: svg('<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/>'),
  bug: svg(
    '<path d="M8 2l1.9 1.9M16 2l-1.9 1.9M9 7.1V6a3 3 0 1 1 6 0v1.1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6.5 13H3M21 13h-3.5M6 7.5 3.5 5M18 7.5 20.5 5M6 17l-2.5 2.5M18 17l2.5 2.5"/>',
  ),
  idea: svg('<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>', 2.5),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  inbox: svg('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>'),
};

export function el(tag: string, attrs: Record<string, string> = {}): HTMLElement {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else node.setAttribute(k, v);
  }
  return node;
}

export function text(tag: string, content: string, className?: string): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

export function button(label: string, className: string, onClick: () => void, attrs: Record<string, string> = {}) {
  const b = el("button", { type: "button", class: className, ...attrs }) as HTMLButtonElement;
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

/**
 * Re-renders `fn` while keeping keyboard focus: the focused element's
 * `data-key` is remembered and the new element with the same key is focused.
 */
export function keepFocus(shadow: ShadowRoot, fn: () => void): void {
  const active = shadow.activeElement as HTMLElement | null;
  const key = active?.getAttribute("data-key");
  fn();
  if (!key) return;
  // Keys are SDK-generated ("vote:<uuid>"), so no escaping is needed.
  const next = shadow.querySelector<HTMLElement>(`[data-key="${key.replace(/"/g, "")}"]`);
  if (next && next !== active) next.focus();
}

// ── Status ────────────────────────────────────────────────────────────────

export const STATUS_LABEL: Record<ItemStatus, string> = {
  open: "Open",
  planned: "Planned",
  in_progress: "In progress",
  shipped: "Shipped",
  closed: "Closed",
};

export function statusLabel(status: string | null | undefined): string {
  return (status && STATUS_LABEL[status as ItemStatus]) || "Open";
}

export function statusChip(status: string): HTMLElement {
  const known = status in STATUS_LABEL ? status : "open";
  return text("span", statusLabel(status), `chip st-${known}`);
}

// ── Time ──────────────────────────────────────────────────────────────────

const parse = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

/** "just now", "5m ago", "3h ago", "2d ago", then "Nov 3". */
export function timeAgo(iso: string, now = Date.now()): string {
  const t = parse(iso);
  if (t === null) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d ago`;
  return shortDate(iso, now);
}

export function shortDate(iso: string, now = Date.now()): string {
  const t = parse(iso);
  if (t === null) return "";
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Time of day for today, otherwise date and time. */
export function messageTime(iso: string, now = Date.now()): string {
  const t = parse(iso);
  if (t === null) return "";
  const d = new Date(t);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? time : `${shortDate(iso, now)}, ${time}`;
}

// ── Errors ────────────────────────────────────────────────────────────────

export function friendlyError(err: unknown): string {
  if (err instanceof FeedbackOSError) {
    switch (err.code) {
      case "invalid_key":
      case "unauthorized":
      case "origin_not_allowed":
        return "Feedback isn't set up correctly for this site.";
      case "subscription_required":
        return "Feedback is temporarily unavailable.";
      case "payload_too_large":
      case "storage_limit_reached":
        return "That screenshot is too large. Try a smaller image.";
      case "invalid_screenshot":
        return "Screenshots must be PNG or JPEG images.";
      case "network_error":
      case "timeout":
        return "You seem to be offline. Check your connection and try again.";
      case "not_found":
        return "This request is no longer available.";
      case "rate_limited":
        return "Too many requests. Please wait a moment and try again.";
    }
    return err.message || "Something went wrong. Please try again.";
  }
  return "Something went wrong. Please try again.";
}
