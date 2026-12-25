"use client";

import fixWebmDuration from "fix-webm-duration";

/**
 * Browsers write WebM recordings without a duration in the file header. Sign-Speak then
 * rejects the file ("Could not measure the duration of the file"), which we hit on the
 * first real camera test. This writes the duration in before upload.
 */
export async function withDuration(blob: Blob, seconds: number): Promise<Blob> {
  if (!blob.type.includes("webm") || !(seconds > 0)) return blob;
  try {
    return await fixWebmDuration(blob, Math.round(seconds * 1000), { logger: false });
  } catch {
    return blob;
  }
}
