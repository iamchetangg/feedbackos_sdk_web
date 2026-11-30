// Entry point for the <script> build (dist/feedbackos.iife.js).
//
//   <script src="https://unpkg.com/feedbackos-web@0.3.0/dist/feedbackos.iife.js"
//           data-key="fos_pk_…" defer></script>
//
// Exposes `window.FeedbackOS` and, when `data-key` is present, initialises the SDK.
import { FeedbackOS, type InitOptions } from "./feedbackos";
import { FeedbackOSClient, SDK_VERSION } from "./client";
import * as errors from "./core/errors";
import type { WidgetOptions } from "./widget/widget";

/** Reads `data-*` attributes from the script tag into init options. Returns null without `data-key`. */
export function optionsFromScript(script: HTMLElement | null): InitOptions | null {
  const d = script?.dataset;
  const key = d?.key?.trim();
  if (!d || !key) return null;

  const widget: WidgetOptions = {};
  if (d.launcher === "false") widget.launcher = false;
  if (d.position === "bottom-left" || d.position === "bottom-right") widget.position = d.position;
  if (d.theme === "light" || d.theme === "dark" || d.theme === "auto") widget.theme = d.theme;
  if (d.primaryColor) widget.primaryColor = d.primaryColor;
  if (d.label) widget.launcherLabel = d.label;
  if (d.size === "fill" || d.size === "default") widget.size = d.size;
  if (d.expandable === "false") widget.expandable = false;
  if (d.launcherOpens === "home" || d.launcherOpens === "form") widget.launcherOpens = d.launcherOpens;

  return {
    publishableKey: key,
    ...(d.apiUrl ? { apiUrl: d.apiUrl } : {}),
    ...(d.appVersion ? { appVersion: d.appVersion } : {}),
    ...(d.debug === "true" ? { debug: true } : {}),
    widget: d.widget === "false" ? false : widget,
  };
}

const api = Object.assign(FeedbackOS, { version: SDK_VERSION, FeedbackOSClient, errors });

if (typeof window !== "undefined") {
  (window as unknown as { FeedbackOS: typeof api }).FeedbackOS = api;
  const script = typeof document !== "undefined" ? (document.currentScript as HTMLElement | null) : null;
  const options = optionsFromScript(script);
  if (options) {
    try {
      FeedbackOS.init(options);
    } catch (err) {
      console.error("[FeedbackOS]", err);
    }
  }
  window.dispatchEvent(new CustomEvent("feedbackos:ready", { detail: api }));
}
