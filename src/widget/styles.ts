// Colour tokens follow the FeedbackOS dashboard theme (feedback_os_frontend/src/index.css):
// Supabase green primary on a Linear-style neutral ladder. Hex values (no oklch) for older browsers.
// The accent family (--fos-primary, -light, -text, --fos-on-primary) is replaced as a
// whole when `widget.primaryColor` is set: see theme.ts.
// Where a dashboard colour is used as small text on a tinted chip and would fall under
// 4.5:1, the text is a slightly deeper shade of the same hue.
export const LIGHT_TOKENS = `
  --fos-primary: #008b5b;
  --fos-primary-light: rgba(0, 139, 91, 0.1);
  --fos-primary-text: #01784f;
  --fos-on-primary: #ffffff;
  --fos-background: #ffffff;
  --fos-surface: #f5f6f6;
  --fos-border: #e6e8eb;
  --fos-title: #08090a;
  --fos-text: #3c4047;
  --fos-muted: #62666d;
  --fos-placeholder: #8a8f98;
  --fos-error: #b83838;
  --fos-error-bg: rgba(214, 69, 69, 0.08);
  --fos-success: #1a7432;
  --fos-success-bg: rgba(39, 166, 68, 0.08);
  --fos-warning: #8a5a00;
  --fos-warning-bg: rgba(242, 201, 76, 0.16);
  --fos-shadow: 0 12px 40px rgba(8, 9, 10, 0.16), 0 2px 8px rgba(8, 9, 10, 0.06);
  --fos-scrim: rgba(8, 9, 10, 0.32);
  --fos-st-open: #62666d;
  --fos-st-open-bg: rgba(138, 143, 152, 0.14);
  --fos-st-planned: #2559b0;
  --fos-st-planned-bg: rgba(47, 110, 209, 0.12);
  --fos-st-in_progress: #8a5a00;
  --fos-st-in_progress-bg: rgba(196, 138, 0, 0.16);
  --fos-st-shipped: #1a7432;
  --fos-st-shipped-bg: rgba(31, 138, 58, 0.12);
  --fos-st-closed: #62666d;
  --fos-st-closed-bg: rgba(180, 184, 190, 0.2);
  --fos-dot-open: #8a8f98;
  --fos-dot-planned: #2f6ed1;
  --fos-dot-in_progress: #c48a00;
  --fos-dot-shipped: #1f8a3a;
`;

export const DARK_TOKENS = `
  --fos-primary: #3ecf8e;
  --fos-primary-light: rgba(62, 207, 142, 0.14);
  --fos-primary-text: #3ecf8e;
  --fos-on-primary: #06140d;
  --fos-background: #0f1011;
  --fos-surface: #141516;
  --fos-border: #23252a;
  --fos-title: #f7f8f8;
  --fos-text: #d0d6e0;
  --fos-muted: #8a8f98;
  --fos-placeholder: #62666d;
  --fos-error: #eb5757;
  --fos-error-bg: rgba(235, 87, 87, 0.12);
  --fos-success: #27a644;
  --fos-success-bg: rgba(39, 166, 68, 0.12);
  --fos-warning: #f2c94c;
  --fos-warning-bg: rgba(242, 201, 76, 0.12);
  --fos-shadow: 0 12px 40px rgba(0, 0, 0, 0.6), 0 2px 8px rgba(0, 0, 0, 0.4);
  --fos-scrim: rgba(1, 1, 2, 0.6);
  --fos-st-open: #8a8f98;
  --fos-st-open-bg: rgba(138, 143, 152, 0.16);
  --fos-st-planned: #4ea7fc;
  --fos-st-planned-bg: rgba(78, 167, 252, 0.16);
  --fos-st-in_progress: #f2c94c;
  --fos-st-in_progress-bg: rgba(242, 201, 76, 0.14);
  --fos-st-shipped: #27a644;
  --fos-st-shipped-bg: rgba(39, 166, 68, 0.16);
  --fos-st-closed: #8a8f98;
  --fos-st-closed-bg: rgba(98, 102, 109, 0.24);
  --fos-dot-open: #8a8f98;
  --fos-dot-planned: #4ea7fc;
  --fos-dot-in_progress: #f2c94c;
  --fos-dot-shipped: #27a644;
`;

export const STYLES = `
:host {
  all: initial;
  ${LIGHT_TOKENS}
  --fos-radius: 14px;
  --fos-font: "Inter Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
:host([data-theme="dark"]) { ${DARK_TOKENS} }
@media (prefers-color-scheme: dark) {
  :host([data-theme="auto"]) { ${DARK_TOKENS} }
}

*, *::before, *::after { box-sizing: border-box; }
.root { font-family: var(--fos-font); font-size: 14px; line-height: 1.45; color: var(--fos-text); }

.launcher {
  position: fixed; bottom: 20px; z-index: var(--fos-z);
  display: inline-flex; align-items: center; gap: 8px;
  padding: 10px 16px; border: 0; border-radius: 999px; cursor: pointer;
  background: var(--fos-primary); color: var(--fos-on-primary);
  font: 600 14px/1 var(--fos-font); box-shadow: var(--fos-shadow);
  transition: transform .15s ease, opacity .15s ease;
}
.launcher:hover { transform: translateY(-1px); }
.launcher:focus-visible { outline: 3px solid var(--fos-primary-light); outline-offset: 2px; }
.launcher svg { width: 18px; height: 18px; }
.launcher[hidden] { display: none; }
.pos-right { right: 20px; }
.pos-left { left: 20px; }

.scrim { position: fixed; inset: 0; z-index: var(--fos-z); background: var(--fos-scrim); animation: fade .15s ease; }
.panel {
  position: fixed; bottom: 20px; z-index: var(--fos-z);
  width: 380px; max-width: calc(100vw - 32px); max-height: calc(100vh - 40px);
  display: flex; flex-direction: column;
  background: var(--fos-background); color: var(--fos-text);
  border: 1px solid var(--fos-border); border-radius: var(--fos-radius);
  box-shadow: var(--fos-shadow); overflow: hidden; animation: rise .18s ease;
}
@media (max-width: 480px) {
  .panel { left: 0 !important; right: 0 !important; bottom: 0; width: 100%; max-width: 100%;
    max-height: 92vh; border-radius: var(--fos-radius) var(--fos-radius) 0 0; }
}
@keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .panel, .scrim { animation: none; } .launcher { transition: none; } }
.panel.tall { height: min(640px, calc(100vh - 40px)); }
@media (max-width: 480px) { .panel.tall { height: 92vh; } }
/* Fill: the whole viewport less a 12px margin (or the safe area, if larger) on every edge. */
.panel.fill {
  top: max(12px, env(safe-area-inset-top)) !important; bottom: max(12px, env(safe-area-inset-bottom)) !important;
  left: max(12px, env(safe-area-inset-left)) !important; right: max(12px, env(safe-area-inset-right)) !important;
  width: auto; height: auto; max-width: none; max-height: none; border-radius: var(--fos-radius);
}
.panel-body, .view { display: flex; flex-direction: column; flex: 1; min-height: 0; }

.header { display: flex; align-items: center; gap: 4px; padding: 16px 16px 8px 20px; flex: none; }
.title { flex: 1; min-width: 0; margin: 0; font-size: 17px; font-weight: 650; color: var(--fos-title); }
.back { margin-left: -10px; }
.back[hidden] { display: none; }
.icon-btn {
  display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px;
  border: 0; border-radius: 8px; background: transparent; color: var(--fos-muted); cursor: pointer;
}
.icon-btn:hover { background: var(--fos-surface); color: var(--fos-title); }
.icon-btn:focus-visible { outline: 2px solid var(--fos-primary); }
.icon-btn svg { width: 18px; height: 18px; }

.body { padding: 8px 20px 20px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }

.types { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.type {
  display: flex; flex-direction: column; align-items: flex-start; gap: 6px; text-align: left;
  padding: 12px; border: 1.5px solid var(--fos-border); border-radius: 12px;
  background: var(--fos-background); color: var(--fos-text); cursor: pointer; font: inherit;
}
.type:hover { border-color: var(--fos-primary); }
.type[aria-checked="true"] { border-color: var(--fos-primary); background: var(--fos-primary-light); }
.type:focus-visible { outline: 2px solid var(--fos-primary); outline-offset: 2px; }
.type svg { width: 20px; height: 20px; color: var(--fos-primary-text); }
.type strong { color: var(--fos-title); font-size: 14px; }
.type span { color: var(--fos-muted); font-size: 12px; }

.field { display: flex; flex-direction: column; gap: 6px; }
label, .label { font-size: 13px; font-weight: 600; color: var(--fos-title); }
.optional { color: var(--fos-muted); font-weight: 400; }
input[type="text"], textarea, select {
  width: 100%; padding: 10px 12px; border: 1px solid var(--fos-border); border-radius: 10px;
  background: var(--fos-background); color: var(--fos-title); font: inherit; font-size: 14px;
}
textarea { min-height: 96px; resize: vertical; }
input::placeholder, textarea::placeholder { color: var(--fos-placeholder); }
input:focus, textarea:focus, select:focus { outline: none; border-color: var(--fos-primary); box-shadow: 0 0 0 3px var(--fos-primary-light); }
.counter { align-self: flex-end; font-size: 11px; color: var(--fos-muted); }

.shots { display: flex; flex-wrap: wrap; gap: 8px; }
.shot { position: relative; width: 64px; height: 64px; border-radius: 10px; overflow: hidden; border: 1px solid var(--fos-border); }
.shot img { width: 100%; height: 100%; object-fit: cover; display: block; }
.shot button {
  position: absolute; top: 3px; right: 3px; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 999px;
  background: rgba(0,0,0,.6); color: #fff; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
}
.shot button svg { width: 12px; height: 12px; }
.add-shot {
  width: 64px; height: 64px; border: 1.5px dashed var(--fos-border); border-radius: 10px;
  background: transparent; color: var(--fos-muted); cursor: pointer; font: inherit; font-size: 12px;
  display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
}
.add-shot:hover { border-color: var(--fos-primary-text); color: var(--fos-primary-text); }
.add-shot:focus-visible { outline: 2px solid var(--fos-primary); }
.add-shot svg { width: 18px; height: 18px; }
.hint { font-size: 12px; color: var(--fos-muted); }
.dropping .body { outline: 2px dashed var(--fos-primary); outline-offset: -8px; }

.alert { padding: 10px 12px; border-radius: 10px; font-size: 13px; background: var(--fos-error-bg); color: var(--fos-error); }

.submit {
  width: 100%; padding: 12px 16px; border: 0; border-radius: 10px; cursor: pointer;
  background: var(--fos-primary); color: var(--fos-on-primary); font: 600 14px/1 var(--fos-font);
}
.submit:disabled { opacity: .5; cursor: not-allowed; }
.submit:focus-visible { outline: 3px solid var(--fos-primary-light); outline-offset: 2px; }
.secondary {
  width: 100%; padding: 11px 16px; border: 1px solid var(--fos-border); border-radius: 10px; cursor: pointer;
  background: var(--fos-background); color: var(--fos-title); font: 600 14px/1 var(--fos-font);
}

.done { align-items: center; text-align: center; padding-top: 24px; }
.badge { width: 56px; height: 56px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; }
.badge svg { width: 28px; height: 28px; }
.badge.ok { background: var(--fos-success-bg); color: var(--fos-success); }
.badge.queued { background: var(--fos-warning-bg); color: var(--fos-warning); }
.done h3 { margin: 4px 0 0; font-size: 17px; color: var(--fos-title); }
.done p { margin: 0; color: var(--fos-muted); }

.link {
  align-self: center; padding: 4px 8px; border: 0; background: none; cursor: pointer;
  color: var(--fos-primary-text); font: 600 13px/1.4 var(--fos-font);
}
.link:hover { text-decoration: underline; }
.secondary.small { width: auto; align-self: center; padding: 8px 14px; font-size: 13px; }
.secondary:focus-visible, .link:focus-visible { outline: 2px solid var(--fos-primary); outline-offset: 2px; }
.muted { color: var(--fos-muted); }
.small { font-size: 12px; margin: 0; }
.center { text-align: center; }

/* Launcher badge */
.launcher-badge {
  min-width: 20px; height: 20px; padding: 0 6px; margin-left: 2px; border-radius: 999px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--fos-on-primary); color: var(--fos-primary); font: 700 11px/1 var(--fos-font);
}
.launcher-badge[hidden] { display: none; }

/* Home: tabs, content, footer */
.tabs {
  display: flex; gap: 4px; margin: 0 16px 8px; padding: 4px; border-radius: 10px;
  background: var(--fos-surface); flex: none;
}
.tabs[hidden] { display: none; }
.tab {
  flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  padding: 7px 8px; border: 0; border-radius: 7px; background: transparent; cursor: pointer;
  color: var(--fos-muted); font: 600 13px/1.2 var(--fos-font); white-space: nowrap;
}
.tab[aria-selected="true"] { background: var(--fos-background); color: var(--fos-title); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.tab:focus-visible { outline: 2px solid var(--fos-primary); outline-offset: 1px; }
.tab-badge {
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; display: inline-flex;
  align-items: center; justify-content: center; background: var(--fos-primary); color: var(--fos-on-primary); font-size: 11px;
}
.tab-badge[hidden] { display: none; }
.tabpanel { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 16px 16px; outline: none; }
.tab-body, .tab-content { display: flex; flex-direction: column; gap: 10px; }
.footer { flex: none; padding: 12px 16px 16px; border-top: 1px solid var(--fos-border); }
.new-request { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.new-request svg { width: 16px; height: 16px; }

.toolbar { display: flex; gap: 6px; }
.seg {
  padding: 6px 12px; border: 1px solid var(--fos-border); border-radius: 999px; background: var(--fos-background);
  color: var(--fos-muted); font: 600 12px/1 var(--fos-font); cursor: pointer;
}
.seg[aria-pressed="true"] { border-color: var(--fos-primary-text); background: var(--fos-primary-light); color: var(--fos-primary-text); }
.seg:focus-visible { outline: 2px solid var(--fos-primary); outline-offset: 1px; }

.placeholder { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 32px 12px; text-align: center; color: var(--fos-muted); }
.placeholder p { margin: 0; }
.placeholder h3 { margin: 0; font-size: 15px; color: var(--fos-title); }
.placeholder.is-error { color: var(--fos-error); }
.empty-icon { width: 44px; height: 44px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; background: var(--fos-primary-light); color: var(--fos-primary-text); }
.empty-icon svg { width: 22px; height: 22px; }

/* Status */
.chip {
  flex: none; display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 650; line-height: 18px; white-space: nowrap;
}
.st-open { color: var(--fos-st-open); background: var(--fos-st-open-bg); }
.st-planned { color: var(--fos-st-planned); background: var(--fos-st-planned-bg); }
.st-in_progress { color: var(--fos-st-in_progress); background: var(--fos-st-in_progress-bg); }
.st-shipped { color: var(--fos-st-shipped); background: var(--fos-st-shipped-bg); }
.st-closed { color: var(--fos-st-closed); background: var(--fos-st-closed-bg); }
.tag { font-size: 11px; color: var(--fos-muted); padding: 2px 8px; border-radius: 999px; border: 1px solid var(--fos-border); }
.tag-mine { color: var(--fos-primary-text); border-color: var(--fos-primary-light); background: var(--fos-primary-light); }

/* Board cards */
.cards, .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.card {
  display: flex; align-items: flex-start; gap: 12px; padding: 12px; border-radius: 12px;
  border: 1px solid var(--fos-border); background: var(--fos-background);
}
.card-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.card-title { color: var(--fos-title); font-size: 14px; overflow-wrap: anywhere; }
.card-desc {
  margin: 0; color: var(--fos-muted); font-size: 13px; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.card-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.vote {
  flex: none; width: 48px; padding: 6px 0; border: 1px solid var(--fos-border); border-radius: 10px;
  background: var(--fos-background); color: var(--fos-muted); cursor: pointer;
  display: inline-flex; flex-direction: column; align-items: center; gap: 2px; font: 700 13px/1 var(--fos-font);
}
.vote svg { width: 16px; height: 16px; }
.vote:hover { border-color: var(--fos-primary-text); color: var(--fos-primary-text); }
.vote[aria-pressed="true"] { border-color: var(--fos-primary-text); background: var(--fos-primary-light); color: var(--fos-primary-text); }
.vote:focus-visible { outline: 2px solid var(--fos-primary); outline-offset: 1px; }
.vote[aria-busy="true"] { opacity: .7; }

/* Roadmap */
.column { display: flex; flex-direction: column; gap: 8px; }
.column + .column { margin-top: 8px; }
.column-title { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 13px; color: var(--fos-title); }
.column-title .count { margin-left: auto; color: var(--fos-muted); font-weight: 500; }
.dot { width: 8px; height: 8px; border-radius: 999px; padding: 0; }
.dot.st-open { background: var(--fos-dot-open); }
.dot.st-planned { background: var(--fos-dot-planned); }
.dot.st-in_progress { background: var(--fos-dot-in_progress); }
.dot.st-shipped { background: var(--fos-dot-shipped); }

/* My requests */
.row {
  width: 100%; display: flex; align-items: center; gap: 8px; padding: 12px; text-align: left; cursor: pointer;
  border: 1px solid var(--fos-border); border-radius: 12px; background: var(--fos-background); color: inherit; font: inherit;
}
.row:hover { border-color: var(--fos-primary); }
.row:focus-visible { outline: 2px solid var(--fos-primary); outline-offset: 1px; }
.row.is-unread { border-color: var(--fos-primary); box-shadow: inset 3px 0 0 var(--fos-primary); }
.row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.row-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
.row-title { color: var(--fos-title); font-size: 14px; overflow-wrap: anywhere; }
.row-meta { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--fos-muted); }
.unread-dot { width: 7px; height: 7px; border-radius: 999px; background: var(--fos-primary); }
.unread-label { color: var(--fos-primary-text); font-weight: 650; }
.row-chevron { flex: none; color: var(--fos-placeholder); display: inline-flex; }
.row-chevron svg { width: 18px; height: 18px; }
.row[aria-current="true"] { border-color: var(--fos-primary); background: var(--fos-primary-light); }

/* My requests side by side (filled panel on a wide screen) */
.home.split .tabpanel { display: flex; flex-direction: column; overflow: hidden; padding: 0; }
.home.split > .footer { display: none; }
.req-split { flex: 1; min-height: 0; display: flex; border-top: 1px solid var(--fos-border); }
.req-side { flex: none; width: clamp(260px, 30%, 360px); display: flex; flex-direction: column; border-right: 1px solid var(--fos-border); }
.req-side > .tab-body { flex: 1; min-height: 0; overflow-y: auto; padding: 12px; }
.req-side-footer { flex: none; padding: 12px; border-top: 1px solid var(--fos-border); }
.req-detail { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.req-detail > .placeholder { margin: auto; }
.req-detail .thread-scroll { padding: 16px 24px; }
.req-detail .composer { padding: 12px 24px 16px; }

/* Thread */
.thread-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 16px 16px; display: flex; flex-direction: column; gap: 14px; }
.thread-card { padding: 14px; border-radius: 12px; background: var(--fos-surface); display: flex; flex-direction: column; gap: 8px; }
.thread-title { margin: 0; font-size: 15px; color: var(--fos-title); overflow-wrap: anywhere; }
.thread-desc { margin: 0; color: var(--fos-text); white-space: pre-wrap; overflow-wrap: anywhere; }
.stepper { list-style: none; display: grid; grid-template-columns: repeat(4, 1fr); margin: 6px 0 0; padding: 0; }
.step { position: relative; display: flex; flex-direction: column; align-items: center; gap: 6px; font-size: 11px; color: var(--fos-muted); text-align: center; }
.step::before {
  content: ""; position: absolute; top: 5px; right: 50%; width: 100%; height: 2px; background: var(--fos-border);
}
.step:first-child::before { display: none; }
.step.is-done::before, .step.is-current::before { background: var(--fos-primary); }
.step-dot { position: relative; width: 12px; height: 12px; border-radius: 999px; background: var(--fos-border); }
.step.is-done .step-dot { background: var(--fos-primary); }
.step.is-current .step-dot { background: var(--fos-primary); box-shadow: 0 0 0 4px var(--fos-primary-light); }
.step.is-current .step-label { color: var(--fos-title); font-weight: 650; }
.messages { display: flex; flex-direction: column; gap: 10px; }
.msg { display: flex; flex-direction: column; gap: 4px; max-width: 85%; }
.msg.me { align-self: flex-end; align-items: flex-end; }
.msg.team { align-self: flex-start; }
.bubble { padding: 9px 12px; border-radius: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
.msg.me .bubble { background: var(--fos-primary); color: var(--fos-on-primary); border-bottom-right-radius: 4px; }
.msg.team .bubble { background: var(--fos-surface); color: var(--fos-title); border: 1px solid var(--fos-border); border-bottom-left-radius: 4px; }
.msg-meta { font-size: 11px; color: var(--fos-muted); }
.event { align-self: center; padding: 3px 10px; border-radius: 999px; font-size: 11px; color: var(--fos-muted); background: var(--fos-surface); }
.composer { flex: none; display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 12px; border-top: 1px solid var(--fos-border); }
.composer[hidden] { display: none; }
.thread-scroll:focus { outline: none; }
.fix-card { display: flex; align-items: center; gap: 12px; margin-top: 4px; padding: 10px 12px; border-radius: 10px; font-size: 13px; }
.fix-card.is-ready { background: var(--fos-warning-bg); }
.fix-card.is-available { background: var(--fos-success-bg); }
.fix-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; color: var(--fos-text); }
.fix-title { color: var(--fos-title); }
.fix-update {
  flex: none; padding: 8px 14px; border-radius: 8px; background: var(--fos-primary); color: var(--fos-on-primary);
  font: 600 13px/1 var(--fos-font); text-decoration: none;
}
.fix-update:focus-visible { outline: 2px solid var(--fos-primary); outline-offset: 2px; }
.composer .alert[hidden] { display: none; }
.composer-row { display: flex; align-items: flex-end; gap: 8px; }
.composer textarea { min-height: 40px; max-height: 120px; resize: none; padding: 9px 12px; overflow-y: auto; }
.send {
  flex: none; width: 40px; height: 40px; border: 0; border-radius: 10px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; background: var(--fos-primary); color: var(--fos-on-primary);
}
.send svg { width: 18px; height: 18px; }
.send:disabled { opacity: .45; cursor: not-allowed; }
.send:focus-visible { outline: 3px solid var(--fos-primary-light); outline-offset: 2px; }

.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; }
`;
