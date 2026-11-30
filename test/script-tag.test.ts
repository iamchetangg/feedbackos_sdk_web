import { describe, expect, it } from "vitest";
import { optionsFromScript } from "../src/script-tag";

function script(attrs: Record<string, string>) {
  const s = document.createElement("script");
  for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
  return s;
}

describe("script tag", () => {
  it("returns null without a key", () => {
    expect(optionsFromScript(null)).toBeNull();
    expect(optionsFromScript(script({ "data-theme": "dark" }))).toBeNull();
  });

  it("reads data attributes", () => {
    expect(
      optionsFromScript(
        script({
          "data-key": " fos_pk_abc12345 ",
          "data-api-url": "https://staging.example",
          "data-app-version": "2.1.0",
          "data-launcher": "false",
          "data-position": "bottom-left",
          "data-theme": "dark",
          "data-primary-color": "#0ea5e9",
          "data-label": "Feedback?",
          "data-launcher-opens": "form",
          "data-size": "fill",
          "data-expandable": "false",
          "data-debug": "true",
        }),
      ),
    ).toEqual({
      publishableKey: "fos_pk_abc12345",
      apiUrl: "https://staging.example",
      appVersion: "2.1.0",
      debug: true,
      widget: {
        launcher: false,
        position: "bottom-left",
        theme: "dark",
        primaryColor: "#0ea5e9",
        launcherLabel: "Feedback?",
        launcherOpens: "form",
        size: "fill",
        expandable: false,
      },
    });
  });

  it("ignores invalid values and supports data-widget=false", () => {
    expect(optionsFromScript(script({ "data-key": "fos_pk_abc12345", "data-theme": "neon", "data-widget": "false" }))).toEqual({
      publishableKey: "fos_pk_abc12345",
      widget: false,
    });
  });

  it("exposes window.FeedbackOS", () => {
    const w = window as unknown as { FeedbackOS: { version: string; open: unknown; errors: object } };
    expect(typeof w.FeedbackOS.open).toBe("function");
    expect(w.FeedbackOS.errors).toHaveProperty("NetworkError");
  });
});
