import { describe, expect, it, vi } from "vitest";
import { HttpClient } from "../src/core/http";
import { PayloadTooLargeError, ValidationError } from "../src/core/errors";
import { blobToDataUrl, compressImage, dataUrlToBlob, uploadScreenshot } from "../src/core/uploads";
import { caught, json } from "./helpers";

const LIMITS = { max_screenshot_bytes: 5_242_880, screenshot_types: ["image/jpeg", "image/png"] };
const identity = async (b: Blob) => b;

function setup() {
  const f = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url.endsWith("/v1/sdk/uploads")) {
      return json(201, {
        upload_id: "11111111-1111-4111-8111-111111111111",
        method: "PUT",
        url: "https://r2.example/ss/abc?sig=1",
        headers: { "Content-Type": "image/png", "Content-Length": "4" },
        expires_at: "2026-11-25T00:00:00Z",
      });
    }
    return new Response(null, { status: 200 });
  });
  const http = new HttpClient({
    publishableKey: "fos_pk_test12345",
    getDeviceId: () => "d",
    fetch: f as unknown as typeof fetch,
  });
  return { f, http };
}

describe("uploadScreenshot", () => {
  it("reserves then PUTs the bytes", async () => {
    const { f, http } = setup();
    const blob = new Blob(["abcd"], { type: "image/png" });
    const id = await uploadScreenshot(http, blob, LIMITS, identity);
    expect(id).toBe("11111111-1111-4111-8111-111111111111");

    const [reserveUrl, reserveInit] = f.mock.calls[0]!;
    expect(reserveUrl).toContain("/v1/sdk/uploads");
    expect(JSON.parse(String(reserveInit!.body))).toEqual({ content_type: "image/png", byte_size: 4 });

    const [putUrl, putInit] = f.mock.calls[1]!;
    expect(putUrl).toBe("https://r2.example/ss/abc?sig=1");
    expect(putInit!.method).toBe("PUT");
    expect(putInit!.headers).toEqual({ "Content-Type": "image/png" });
    expect(putInit!.body).toBe(blob);
  });

  it("rejects unsupported types before calling the API", async () => {
    const { f, http } = setup();
    const err = await caught(uploadScreenshot(http, new Blob(["x"], { type: "image/gif" }), LIMITS, identity));
    expect(err).toBeInstanceOf(ValidationError);
    expect(f).not.toHaveBeenCalled();
  });

  it("rejects files over the limit", async () => {
    const { http } = setup();
    const big = new Blob([new Uint8Array(10)], { type: "image/png" });
    const err = await caught(uploadScreenshot(http, big, { ...LIMITS, max_screenshot_bytes: 5 }, identity));
    expect(err).toBeInstanceOf(PayloadTooLargeError);
  });

  it("surfaces a failed PUT", async () => {
    const { f, http } = setup();
    f.mockImplementation(async (url: string) =>
      url.endsWith("/uploads")
        ? json(201, { upload_id: "u", method: "PUT", url: "https://r2.example/x", headers: {}, expires_at: "" })
        : new Response("CORS", { status: 403 }),
    );
    const err = await caught(uploadScreenshot(http, new Blob(["x"], { type: "image/png" }), LIMITS, identity));
    expect(err.code).toBe("upload_failed");
  });
});

describe("compressImage", () => {
  it("passes small JPEG/PNG through", async () => {
    const b = new Blob(["x"], { type: "image/jpeg" });
    await expect(compressImage(b)).resolves.toBe(b);
  });

  it("rejects non-images", async () => {
    const err = await caught(compressImage(new Blob(["x"], { type: "text/plain" })));
    expect(err).toBeInstanceOf(ValidationError);
  });
});

describe("data URLs", () => {
  it("round-trips a blob", async () => {
    const blob = new Blob([new Uint8Array([0, 1, 2, 250, 255])], { type: "image/png" });
    const url = await blobToDataUrl(blob);
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
    const back = dataUrlToBlob(url);
    expect(back.type).toBe("image/png");
    expect(Array.from(new Uint8Array(await back.arrayBuffer()))).toEqual([0, 1, 2, 250, 255]);
  });
});
