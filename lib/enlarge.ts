"use client";

import { MIN_HEIGHT } from "@/components/app/recorder";
import { withDuration } from "@/lib/webm";

const MIME_CHOICES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];

/**
 * An uploaded video that is too small for IRIS 5 to read is played once onto a larger
 * canvas and re-recorded. It takes as long as the video itself. Videos that are already
 * large enough are returned untouched.
 */
export async function enlargeIfSmall(file: Blob, onProgress: (fraction: number) => void, maxSeconds = Infinity): Promise<{ blob: Blob; mime: string; enlarged: boolean }> {
  const same = { blob: file, mime: file.type.split(";")[0], enlarged: false };
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.src = url;
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve();
      v.onerror = () => reject(new Error("This video could not be opened."));
    });
    if (Number.isFinite(v.duration) && v.duration > maxSeconds + 1) throw new Error(`That video is ${Math.round(v.duration)} seconds long. The limit is ${maxSeconds} seconds. Please send a shorter message.`);
    // The short side decides: a 360x640 phone video is as small as a 640x360 one.
    const shortSide = Math.min(v.videoWidth, v.videoHeight);
    if (!shortSide || shortSide >= 600 || typeof MediaRecorder === "undefined") return same;

    const scale = MIN_HEIGHT / shortSide;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round((v.videoWidth * scale) / 2) * 2;
    canvas.height = Math.round((v.videoHeight * scale) / 2) * 2;
    const g = canvas.getContext("2d");
    if (!g) return same;
    g.imageSmoothingQuality = "high";
    const mime = MIME_CHOICES.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: mime || undefined, videoBitsPerSecond: 2_500_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    const done = new Promise<void>((resolve) => (rec.onstop = () => resolve()));

    let raf = 0;
    const draw = () => {
      g.drawImage(v, 0, 0, canvas.width, canvas.height);
      if (Number.isFinite(v.duration) && v.duration > 0) onProgress(Math.min(1, v.currentTime / v.duration));
      raf = requestAnimationFrame(draw);
    };
    const startedAt = performance.now();
    rec.start(1000);
    draw();
    await v.play();
    await new Promise<void>((resolve) => (v.onended = () => resolve()));
    cancelAnimationFrame(raf);
    rec.stop();
    await done;
    const type = (rec.mimeType || mime || "video/webm").split(";")[0];
    const seconds = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (performance.now() - startedAt) / 1000;
    return { blob: await withDuration(new Blob(chunks, { type }), seconds), mime: type, enlarged: true };
  } finally {
    URL.revokeObjectURL(url);
  }
}
