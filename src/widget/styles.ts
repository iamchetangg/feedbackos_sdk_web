// Colour tokens follow the Flutter SDK theme (lib/core/theme/theme.dart).
export const LIGHT_TOKENS = `
  --fos-primary: #4f46e5;
  --fos-primary-light: #eef2ff;
  --fos-on-primary: #ffffff;
  --fos-background: #ffffff;
  --fos-surface: #f7f7f8;
  --fos-border: #e4e4e7;
  --fos-title: #18181b;
  --fos-text: #3f3f46;
  --fos-muted: #71717a;
  --fos-placeholder: #a1a1aa;
  --fos-error: #dc2626;
  --fos-error-bg: #fef2f2;
  --fos-success: #16a34a;
  --fos-success-bg: #f0fdf4;
  --fos-warning: #b45309;
  --fos-warning-bg: #fffbeb;
  --fos-shadow: 0 12px 40px rgba(15, 23, 42, 0.18), 0 2px 8px rgba(15, 23, 42, 0.08);
  --fos-scrim: rgba(15, 23, 42, 0.32);
`;

export const DARK_TOKENS = `
  --fos-primary: #818cf8;
  --fos-primary-light: rgba(129, 140, 248, 0.16);
  --fos-on-primary: #0b0b10;
  --fos-background: #18181b;
  --fos-surface: #232327;
  --fos-border: #34343a;
  --fos-title: #fafafa;
  --fos-text: #d4d4d8;
  --fos-muted: #a1a1aa;
  --fos-placeholder: #71717a;
  --fos-error: #f87171;
  --fos-error-bg: rgba(248, 113, 113, 0.12);
  --fos-success: #4ade80;
  --fos-success-bg: rgba(74, 222, 128, 0.12);
  --fos-warning: #fbbf24;
  --fos-warning-bg: rgba(251, 191, 36, 0.12);
  --fos-shadow: 0 12px 40px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.3);
  --fos-scrim: rgba(0, 0, 0, 0.5);
`;

export const STYLES = `
:host {
  all: initial;
  ${LIGHT_TOKENS}
  --fos-radius: 14px;
  --fos-font: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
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

.header { display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 8px 20px; }
.title { margin: 0; font-size: 17px; font-weight: 650; color: var(--fos-title); }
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
.type svg { width: 20px; height: 20px; color: var(--fos-primary); }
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
.add-shot:hover { border-color: var(--fos-primary); color: var(--fos-primary); }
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


.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); border: 0; }
`;
