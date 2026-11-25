import { describe, expect, it } from "vitest";
import { DEVICE_ID_KEY, IdentityStore, USER_ID_KEY, uuidv4 } from "../src/core/identity";
import { MemoryStore } from "../src/core/storage";
import { collectDeviceInfo, parseBrowser, parseOs } from "../src/core/device";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("IdentityStore", () => {
  it("creates and persists a lowercase v4 device id", () => {
    const store = new MemoryStore();
    const id = new IdentityStore(store).getDeviceId();
    expect(id).toMatch(UUID_RE);
    expect(store.get(DEVICE_ID_KEY)).toBe(id);
    expect(new IdentityStore(store).getDeviceId()).toBe(id);
  });

  it("replaces a corrupt saved id", () => {
    const store = new MemoryStore();
    store.set(DEVICE_ID_KEY, "garbage");
    expect(new IdentityStore(store).getDeviceId()).toMatch(UUID_RE);
  });

  it("persists and clears the external user id", () => {
    const store = new MemoryStore();
    const ids = new IdentityStore(store);
    ids.setExternalUserId("user_42");
    expect(new IdentityStore(store).getExternalUserId()).toBe("user_42");
    ids.setExternalUserId(null);
    expect(store.get(USER_ID_KEY)).toBeNull();
  });

  it("clear() rotates the device id", () => {
    const ids = new IdentityStore(new MemoryStore());
    const first = ids.getDeviceId();
    ids.clear();
    expect(ids.getDeviceId()).not.toBe(first);
  });

  it("uuidv4 fallback produces valid ids", () => {
    for (let i = 0; i < 20; i++) expect(uuidv4()).toMatch(UUID_RE);
  });
});

const UA = {
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  winEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  linuxFirefox: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
};

describe("device info", () => {
  it.each([
    [UA.macChrome, "macOS 10.15.7", "Chrome 131"],
    [UA.winEdge, "Windows 10", "Edge 131"],
    [UA.iphoneSafari, "iOS 17.5", "Safari 17.5"],
    [UA.androidChrome, "Android 14", "Chrome 131"],
    [UA.linuxFirefox, "Linux", "Firefox 133"],
  ])("parses %s", (ua, os, browser) => {
    expect(parseOs(ua)).toBe(os);
    expect(parseBrowser(ua)).toBe(browser);
  });

  it("collects info with defaults and limits", () => {
    const info = collectDeviceInfo({ appVersion: "x".repeat(40) }, { userAgent: UA.macChrome, language: "en-GB" });
    expect(info).toEqual({
      os_version: "macOS 10.15.7",
      app_version: "x".repeat(32),
      device_model: "Chrome 131",
      locale: "en-GB",
    });
  });

  it("falls back when nothing is known", () => {
    expect(collectDeviceInfo({ build: "  " }, {})).toEqual({
      os_version: "Unknown",
      app_version: "web",
      device_model: "Browser",
    });
  });
});
