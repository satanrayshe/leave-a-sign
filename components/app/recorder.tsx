"use client";

import { withDuration } from "@/lib/webm";
import { useCallback, useEffect, useRef, useState } from "react";
import { CameraOff, Square, Sun, SunDim } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface Recording {
  blob: Blob;
  mime: string;
  seconds: number;
  /** Cheap checks done in the browser while recording. */
  tooDark: boolean;
  littleMovement: boolean;
}

const MIME_CHOICES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
const DARK_LUMA = 45;
/**
 * IRIS 5 returned nothing for the 640x360 and 480x270 test clips and read the same clips
 * correctly once they were enlarged (eval/RESULTS.md). So a small camera picture is drawn
 * onto a larger canvas and the canvas is what gets recorded.
 */
export const MIN_HEIGHT = 720;
const STILL_DIFF = 2.2;

type Phase = "starting" | "blocked" | "ready" | "countdown" | "recording";

/**
 * Camera recorder for signing. No microphone is requested. The frame guide shows where
 * head and hands need to be, and the stop button doubles as the time-left ring.
 */
export function Recorder({ maxSeconds, onDone, onCancel }: { maxSeconds: number; onDone: (r: Recording) => void; onCancel: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const stats = useRef({ lumaSum: 0, diffSum: 0, n: 0 });
  const prevFrame = useRef<Uint8ClampedArray | null>(null);
  const drawLoop = useRef(0);

  // The preview box takes the shape of the camera picture, so what is shown is what is sent.
  const [shape, setShape] = useState("3 / 4");
  const [phase, setPhase] = useState<Phase>("starting");
  const [count, setCount] = useState(3);
  const [elapsed, setElapsed] = useState(0);
  const [dark, setDark] = useState(false);

  // Camera on, and off again when the component leaves.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setPhase("ready");
      } catch {
        if (!cancelled) setPhase("blocked");
      }
    })();
    return () => {
      cancelled = true;
      cancelAnimationFrame(drawLoop.current);
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Sample a tiny copy of the picture twice a second: how bright is it, and is anything moving?
  useEffect(() => {
    if (phase === "starting" || phase === "blocked") return;
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 24;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    const id = setInterval(() => {
      const v = videoRef.current;
      if (!g || !v || v.readyState < 2) return;
      g.drawImage(v, 0, 0, 32, 24);
      const px = g.getImageData(0, 0, 32, 24).data;
      let luma = 0;
      let diff = 0;
      const prev = prevFrame.current;
      for (let i = 0; i < px.length; i += 4) {
        const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        luma += y;
        if (prev) diff += Math.abs(y - prev[i]);
        px[i] = y;
      }
      const n = px.length / 4;
      prevFrame.current = px;
      setDark(luma / n < DARK_LUMA);
      if (recorderRef.current?.state === "recording") {
        stats.current.lumaSum += luma / n;
        stats.current.diffSum += prev ? diff / n : 0;
        stats.current.n += 1;
      }
    }, 500);
    return () => clearInterval(id);
  }, [phase]);

  const stop = useCallback(() => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  const begin = useCallback(() => {
    const camera = streamRef.current;
    const v = videoRef.current;
    if (!camera || !v) return;
    let stream = camera;
    if (v.videoHeight > 0 && v.videoHeight < MIN_HEIGHT) {
      const scale = MIN_HEIGHT / v.videoHeight;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round((v.videoWidth * scale) / 2) * 2;
      canvas.height = MIN_HEIGHT;
      const g = canvas.getContext("2d");
      if (g) {
        g.imageSmoothingQuality = "high";
        const draw = () => {
          g.drawImage(v, 0, 0, canvas.width, canvas.height);
          drawLoop.current = requestAnimationFrame(draw);
        };
        draw();
        stream = canvas.captureStream(30);
      }
    }
    const mime = MIME_CHOICES.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 2_500_000 });
    chunks.current = [];
    stats.current = { lumaSum: 0, diffSum: 0, n: 0 };
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.current.push(e.data);
    rec.onstop = async () => {
      cancelAnimationFrame(drawLoop.current);
      navigator.vibrate?.([60, 60, 60]);
      const type = (rec.mimeType || mime || "video/webm").split(";")[0];
      const s = stats.current;
      const seconds = (performance.now() - startedAt.current) / 1000;
      onDone({
        blob: await withDuration(new Blob(chunks.current, { type }), seconds),
        mime: type,
        seconds,
        tooDark: s.n > 0 && s.lumaSum / s.n < DARK_LUMA,
        littleMovement: s.n > 2 && s.diffSum / s.n < STILL_DIFF,
      });
    };
    recorderRef.current = rec;
    startedAt.current = performance.now();
    rec.start(1000);
    navigator.vibrate?.(120);
    setElapsed(0);
    setPhase("recording");
  }, [onDone]);

  // 3-2-1, so both hands are free before recording starts.
  useEffect(() => {
    if (phase !== "countdown") return;
    if (count === 0) {
      begin();
      return;
    }
    const id = setTimeout(() => setCount((c) => c - 1), 800);
    return () => clearTimeout(id);
  }, [phase, count, begin]);

  useEffect(() => {
    if (phase !== "recording") return;
    const id = setInterval(() => {
      const s = (performance.now() - startedAt.current) / 1000;
      setElapsed(s);
      if (s >= maxSeconds) stop();
    }, 200);
    return () => clearInterval(id);
  }, [phase, maxSeconds, stop]);

  const fraction = Math.min(1, elapsed / maxSeconds);
  const R = 34;
  const C = 2 * Math.PI * R;
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  if (phase === "blocked") {
    return (
      <div className="enter rounded-xl border bg-card p-6 text-center">
        <CameraOff aria-hidden className="mx-auto mb-3 size-8 text-muted-foreground" />
        <p className="text-lg font-semibold">The camera is blocked</p>
        <p className="mx-auto mt-1 max-w-sm text-muted-foreground">Allow camera access for this page in your browser, then try again. You can also upload a video you already recorded.</p>
        <Button size="lg" variant="outline" className="mt-4 h-11 px-5 text-base" onClick={onCancel}>
          Go back
        </Button>
      </div>
    );
  }

  return (
    <div className="enter">
      <div style={{ aspectRatio: shape }} className="relative mx-auto max-h-[70vh] w-full max-w-md overflow-hidden rounded-2xl bg-foreground shadow-[0_2.8px_2.2px_rgba(0,_0,_0,_0.034),_0_6.7px_5.3px_rgba(0,_0,_0,_0.048),_0_12.5px_10px_rgba(0,_0,_0,_0.06),_0_22.3px_17.9px_rgba(0,_0,_0,_0.072),_0_41.8px_33.4px_rgba(0,_0,_0,_0.086),_0_100px_80px_rgba(0,_0,_0,_0.12)] sm:aspect-[4/3]">
        {/* Mirrored like a mirror, which is how people expect to see themselves sign. */}
        <video ref={videoRef} muted playsInline onLoadedMetadata={(e) => e.currentTarget.videoWidth && setShape(`${e.currentTarget.videoWidth} / ${e.currentTarget.videoHeight}`)} className="h-full w-full -scale-x-100 object-contain" aria-label="Camera preview" />

        {phase === "starting" && <div className="shimmer absolute inset-0" role="status" aria-label="Starting the camera" />}

        {/* Frame guide: head near the top line, hands inside the box. */}
        {phase !== "starting" && (
          <div aria-hidden className={cn("pointer-events-none absolute inset-x-[9%] bottom-[5%] top-[7%] rounded-[1.4rem] border-2 border-dashed transition-colors duration-[var(--t-state)]", phase === "recording" ? "border-white/25" : "border-white/70")} />
        )}

        {phase === "ready" && (
          <p className="pop absolute inset-x-0 top-3 mx-auto w-fit max-w-[88%] rounded-full bg-foreground/75 px-3 py-1.5 text-center text-sm font-medium text-primary-foreground">Keep your head and both hands inside the frame</p>
        )}

        {phase !== "starting" && (
          <p className={cn("absolute left-3 bottom-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", dark ? "bg-flag text-flag-ink" : "bg-foreground/70 text-primary-foreground")} role="status">
            {dark ? <SunDim aria-hidden className="size-3.5" /> : <Sun aria-hidden className="size-3.5" />}
            {dark ? "Too dark. Face a light or window" : "Light is good"}
          </p>
        )}

        {phase === "countdown" && (
          <div className="absolute inset-0 flex items-center justify-center bg-foreground/35" role="status" aria-live="assertive">
            <span key={count} className="pop text-[7rem] font-bold leading-none text-white tabular">
              {count || "Go"}
            </span>
          </div>
        )}

        {phase === "recording" && (
          <p className="absolute right-3 top-3 inline-flex items-center gap-2 rounded-full bg-foreground/75 px-3 py-1.5 text-sm font-semibold text-primary-foreground tabular" role="timer">
            <span aria-hidden className="rec-dot size-2.5 rounded-full bg-stop" />
            {mmss(elapsed)} / {mmss(maxSeconds)}
          </p>
        )}
      </div>

      <div className="mt-5 flex items-center justify-center gap-4">
        {phase === "recording" ? (
          // The stop button is the progress display: the ring closes as the minute runs out.
          <button type="button" onClick={stop} className="relative flex size-20 items-center justify-center rounded-full bg-card text-stop transition-transform duration-[var(--t-press)] active:scale-95" aria-label={`Stop recording. ${Math.ceil(maxSeconds - elapsed)} seconds left`}>
            <svg aria-hidden viewBox="0 0 80 80" className="absolute inset-0 -rotate-90">
              <circle cx="40" cy="40" r={R} fill="none" stroke="var(--line)" strokeWidth="5" />
              <circle cx="40" cy="40" r={R} fill="none" stroke="var(--stop)" strokeWidth="5" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - fraction)} style={{ transition: "stroke-dashoffset 220ms linear" }} />
            </svg>
            <Square aria-hidden className="size-7 fill-current" />
          </button>
        ) : (
          <>
            <Button variant="ghost" className="h-11 px-4 text-base" onClick={onCancel}>
              Cancel
            </Button>
            <button
              type="button"
              disabled={phase !== "ready"}
              onClick={() => {
                setCount(3);
                setPhase("countdown");
              }}
              className="flex h-16 items-center gap-3 rounded-full bg-stop pl-3 pr-6 text-lg font-semibold text-white transition-transform duration-[var(--t-press)] hover:brightness-110 active:scale-[0.97] disabled:opacity-50"
            >
              <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-white/20">
                <span className="size-4 rounded-full bg-white" />
              </span>
              {phase === "countdown" ? "Get ready" : "Start signing"}
            </button>
          </>
        )}
      </div>
      <p className="mt-3 text-center text-sm text-muted-foreground">{phase === "recording" ? "Sign your message. Tap the square when you finish." : `Up to ${maxSeconds} seconds. No sound is recorded.`}</p>
    </div>
  );
}
