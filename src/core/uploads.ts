import { FeedbackOSError, PayloadTooLargeError, ValidationError } from "./errors";
import type { HttpClient } from "./http";
import type { UploadReservation } from "./types";

/** Target size for compressed screenshots (same as the Flutter SDK). */
export const TARGET_BYTES = 256 * 1024;
export const DEFAULT_MAX_BYTES = 5_242_880;
export const DEFAULT_TYPES = ["image/jpeg", "image/png"];
const MAX_DIMENSION = 2560;

export interface UploadLimits {
  max_screenshot_bytes: number;
  screenshot_types: string[];
}

export type Compressor = (blob: Blob) => Promise<Blob>;

function isImage(blob: Blob): boolean {
  return blob.type.startsWith("image/");
}

/**
 * Re-encodes an image as JPEG until it is at most `TARGET_BYTES`, lowering quality first
 * and then resolution. Already-small JPEG/PNG files are returned unchanged.
 */
export const compressImage: Compressor = async (blob) => {
  if (!isImage(blob)) {
    throw new ValidationError("Screenshots must be images", { code: "invalid_screenshot" });
  }
  if (blob.size <= TARGET_BYTES && DEFAULT_TYPES.includes(blob.type)) return blob;
  if (typeof createImageBitmap !== "function") return blob;

  const bitmap = await createImageBitmap(blob);
  try {
    let scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    let best: Blob | null = null;
    for (let pass = 0; pass < 5; pass++) {
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      for (const quality of [0.85, 0.7, 0.55, 0.4]) {
        const out = await encodeJpeg(bitmap, w, h, quality);
        if (!best || out.size < best.size) best = out;
        if (out.size <= TARGET_BYTES) return out;
      }
      scale *= 0.75;
    }
    return best ?? blob;
  } finally {
    bitmap.close?.();
  }
};

async function encodeJpeg(bitmap: ImageBitmap, w: number, h: number, quality: number): Promise<Blob> {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    paint(ctx, bitmap, w, h);
    return canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  paint(ctx, bitmap, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Encoding failed"))), "image/jpeg", quality),
  );
}

function paint(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  bitmap: ImageBitmap,
  w: number,
  h: number,
) {
  // JPEG has no alpha: paint white under transparent PNGs instead of black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
}

/** Compresses (if needed), reserves an upload, and PUTs the bytes. Returns the upload id. */
export async function uploadScreenshot(
  http: HttpClient,
  file: Blob,
  limits: UploadLimits,
  compress: Compressor = compressImage,
): Promise<string> {
  const blob = await compress(file);
  const types = limits.screenshot_types.length ? limits.screenshot_types : DEFAULT_TYPES;
  if (!types.includes(blob.type)) {
    throw new ValidationError(`Unsupported screenshot type: ${blob.type || "unknown"}`, {
      code: "invalid_screenshot",
    });
  }
  if (blob.size > limits.max_screenshot_bytes) {
    throw new PayloadTooLargeError("Screenshot is too large", { code: "payload_too_large" });
  }

  const reservation = await http.post<UploadReservation>("/uploads", {
    content_type: blob.type,
    byte_size: blob.size,
  });
  if (reservation.method !== "PUT" || !reservation.url) {
    throw new FeedbackOSError("Unexpected upload reservation", { code: "upload_failed" });
  }
  await http.putBinary(reservation.url, blob, reservation.headers ?? {});
  return reservation.upload_id;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const match = dataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!match) throw new Error("Invalid data URL");
  const type = match[1] ?? "application/octet-stream";
  const data = match[3] ?? "";
  if (!match[2]) return new Blob([decodeURIComponent(data)], { type });
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
