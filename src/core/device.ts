import type { DeviceInfo } from "./types";

export const PLATFORM = "web";

export interface DeviceInfoOptions {
  appVersion?: string;
  build?: string;
}

interface NavigatorLike {
  userAgent?: string;
  language?: string;
  userAgentData?: { platform?: string; mobile?: boolean };
}

/** Trims to the backend's limits (src/contracts/sdk.ts DeviceSchema). Empty values become a fallback. */
function clip(value: string | undefined, max: number, fallback?: string): string | undefined {
  const v = (value ?? "").replace(/\s+/g, " ").trim();
  if (!v) return fallback;
  return v.length > max ? v.slice(0, max) : v;
}

/** Best-effort OS name and version from the user agent, e.g. "macOS 10.15.7", "Windows 10", "iOS 17.5". */
export function parseOs(ua: string, uaDataPlatform?: string): string {
  let m: RegExpMatchArray | null;
  if ((m = ua.match(/(?:iPhone|iPad|iPod).*? OS (\d+(?:[_.]\d+)*)/))) return `iOS ${m[1]!.replace(/_/g, ".")}`;
  if ((m = ua.match(/Android (\d+(?:\.\d+)*)/))) return `Android ${m[1]}`;
  if ((m = ua.match(/CrOS [^ ]+ (\d+(?:\.\d+)*)/))) return `ChromeOS ${m[1]}`;
  if ((m = ua.match(/Windows NT (\d+\.\d+)/))) {
    const map: Record<string, string> = { "10.0": "10", "6.3": "8.1", "6.2": "8", "6.1": "7" };
    return `Windows ${map[m[1]!] ?? m[1]}`;
  }
  if ((m = ua.match(/Mac OS X (\d+(?:[_.]\d+)*)/))) return `macOS ${m[1]!.replace(/_/g, ".")}`;
  if (/Linux/.test(ua)) return "Linux";
  return uaDataPlatform || "Unknown";
}

/** Browser name and major version, e.g. "Chrome 131", "Safari 18.1", "Firefox 133". */
export function parseBrowser(ua: string): string {
  const tests: Array<[RegExp, string]> = [
    [/Edg(?:e|A|iOS)?\/(\d+)/, "Edge"],
    [/OPR\/(\d+)/, "Opera"],
    [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
    [/Firefox\/(\d+)/, "Firefox"],
    [/FxiOS\/(\d+)/, "Firefox"],
    [/CriOS\/(\d+)/, "Chrome"],
    [/Chrome\/(\d+)/, "Chrome"],
  ];
  for (const [re, name] of tests) {
    const m = ua.match(re);
    if (m) return `${name} ${m[1]}`;
  }
  const safari = ua.match(/Version\/(\d+(?:\.\d+)?).*Safari\//);
  if (safari) return `Safari ${safari[1]}`;
  return "Browser";
}

/** Header values must be printable ASCII or `fetch` throws. */
function headerValue(value: string | undefined): string | undefined {
  return clip((value ?? "").replace(/[^\x20-\x7e]/g, ""), 32);
}

/** Tells the server which version of the app is running now, so it knows when a fix has arrived. */
export function appVersionHeaders(opts: DeviceInfoOptions = {}): Record<string, string> {
  const version = headerValue(opts.appVersion);
  const build = headerValue(opts.build);
  return {
    "X-FeedbackOS-Platform": PLATFORM,
    ...(version ? { "X-FeedbackOS-App-Version": version } : {}),
    ...(build ? { "X-FeedbackOS-App-Build": build } : {}),
  };
}

export function collectDeviceInfo(opts: DeviceInfoOptions = {}, nav?: NavigatorLike): DeviceInfo {
  const n: NavigatorLike = nav ?? (typeof navigator !== "undefined" ? (navigator as NavigatorLike) : {});
  const ua = n.userAgent ?? "";
  const info: DeviceInfo = {
    os_version: clip(parseOs(ua, n.userAgentData?.platform), 32, "Unknown")!,
    app_version: clip(opts.appVersion, 32, "web")!,
    device_model: clip(parseBrowser(ua), 64, "Browser")!,
  };
  const build = clip(opts.build, 32);
  if (build) info.build = build;
  const locale = clip(n.language, 35);
  if (locale) info.locale = locale;
  return info;
}
