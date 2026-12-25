"use client";

/** Small fetch wrapper for the browser: JSON in, JSON out, errors as readable messages. */
export class ApiProblem extends Error {
  status: number;
  limit?: string;
  constructor(status: number, message: string, limit?: string) {
    super(message);
    this.status = status;
    this.limit = limit;
  }
}

export async function api<T>(url: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init?.method ?? (init?.body === undefined ? "GET" : "POST"),
      headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init?.signal,
      cache: "no-store",
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiProblem(0, "You seem to be offline. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; limit?: string };
  if (!res.ok) throw new ApiProblem(res.status, data.error ?? "Something went wrong. Please try again.", data.limit);
  return data as T;
}

/** PUT a file with upload progress (fetch cannot report it). */
export function putWithProgress(url: string, headers: Record<string, string>, blob: Blob, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    signal?.addEventListener("abort", () => xhr.abort());
    xhr.onabort = () => reject(new DOMException("Upload stopped", "AbortError"));
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiProblem(xhr.status, xhr.status === 413 ? "The video is too large." : "The upload did not finish. Please try again.")));
    xhr.onerror = () => reject(new ApiProblem(0, "The upload did not finish. Check your connection and try again."));
    xhr.send(blob);
  });
}

export function timeAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export function download(filename: string, content: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const links = new Map<string, { url: string; at: number }>();
/**
 * A video link is signed afresh in every response. Handing a new one to the player each
 * time the page asks for news makes it load the video again, so the link already in use
 * is kept while it is still valid (links last 30 minutes).
 */
export function steadyLink(id: string, url: string, now = Date.now()): string {
  const had = links.get(id);
  if (had && url && now - had.at < 20 * 60_000) return had.url;
  links.set(id, { url, at: now });
  return url;
}
