/**
 * Minimal typed client for the Sign-Speak v1 REST API.
 * Docs: https://docs.sign-speak.com
 *
 * Server-side only. The secret key never leaves this module.
 */

export const SIGN_SPEAK_BASE = "https://api.sign-speak.com/v1";

export type JobStatus = "queued" | "in_progress" | "completed" | "failed" | "canceled";

export interface Segment {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface ApiError {
  type: string;
  code: string;
  message: string;
  param?: string | null;
}

export interface SignTranslation {
  id: string;
  object: "sign.translation";
  model: string;
  status: JobStatus;
  created_at: number;
  started_at: number | null;
  completed_at: number | null;
  text: string | null;
  confidence: number | null;
  segments: Segment[];
  usage: { input_seconds: number } | null;
  error: ApiError | null;
  metadata: Record<string, unknown> | null;
}

export interface OutputMedia {
  file_id: string;
  url: string;
  expires_at: number;
  mime_type?: string;
  duration_sec?: number;
}

export interface SignGeneration {
  id: string;
  object: "sign.generation";
  model: string;
  status: JobStatus;
  created_at: number;
  completed_at: number | null;
  output: OutputMedia | null;
  segments?: Segment[];
  usage: { input_seconds: number } | null;
  error: ApiError | null;
}

export interface UsageReport {
  /** One row per day: billed seconds, requests and credits. */
  data: Array<{ start_time?: number; end_time?: number; input_seconds?: number; requests?: number; credits?: number } & Record<string, unknown>>;
  quota: {
    input_seconds: { limit_seconds: number | null; used_seconds: number };
    period: string;
  };
}

export type MediaInput =
  | { file_id: string }
  | { url: string }
  | { data: string; mime_type: string };

export class SignSpeakError extends Error {
  status: number;
  code: string;
  requestId?: string;
  retryAfter?: number;
  constructor(status: number, code: string, message: string, requestId?: string, retryAfter?: number) {
    super(message);
    this.name = "SignSpeakError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

export interface ClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Retries for 429 rate_limited, 500 and 503. Default 3. */
  maxRetries?: number;
  /** Injected for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const RETRYABLE = new Set([500, 503]);

export function createSignSpeak(opts: ClientOptions) {
  const base = opts.baseUrl ?? SIGN_SPEAK_BASE;
  const f = opts.fetchImpl ?? fetch;
  const maxRetries = opts.maxRetries ?? 3;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function request<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    let attempt = 0;
    for (;;) {
      const headers: Record<string, string> = { Authorization: `Bearer ${opts.apiKey}` };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      let res: Response;
      try {
        res = await f(base + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          cache: "no-store",
        });
      } catch (e) {
        // Network failure. Safe to retry only when the request is idempotent.
        if (attempt < maxRetries && (method === "GET" || idempotencyKey)) {
          attempt++;
          await sleep(400 * 2 ** attempt);
          continue;
        }
        throw new SignSpeakError(0, "network_error", e instanceof Error ? e.message : "network error");
      }
      if (res.ok) return (await res.json()) as T;

      let code = "http_" + res.status;
      let message = res.statusText;
      let requestId = res.headers.get("request-id") ?? undefined;
      try {
        const j = (await res.json()) as { error?: ApiError; request_id?: string };
        if (j.error) {
          code = j.error.code;
          message = j.error.message;
        }
        requestId = j.request_id ?? requestId;
      } catch {
        /* non-JSON error body */
      }
      const retryAfter = Number(res.headers.get("retry-after")) || undefined;
      const retryable = RETRYABLE.has(res.status) || (res.status === 429 && code === "rate_limited");
      // A POST without an idempotency key could create (and bill) a second job.
      const safe = method === "GET" || Boolean(idempotencyKey);
      if (retryable && safe && attempt < maxRetries) {
        attempt++;
        await sleep(Math.max((retryAfter ?? 0) * 1000, 400 * 2 ** attempt));
        continue;
      }
      throw new SignSpeakError(res.status, code, message, requestId, retryAfter);
    }
  }

  return {
    createTranslation(args: { model: string; input: MediaInput; hint?: string; metadata?: Record<string, unknown>; idempotencyKey: string }) {
      const body: Record<string, unknown> = { model: args.model, input: args.input };
      if (args.hint) body.hint = args.hint;
      if (args.metadata) body.metadata = args.metadata;
      return request<SignTranslation>("POST", "/sign/translations", body, args.idempotencyKey);
    },
    getTranslation(id: string) {
      return request<SignTranslation>("GET", `/sign/translations/${encodeURIComponent(id)}`);
    },
    cancelTranslation(id: string) {
      return request<SignTranslation>("POST", `/sign/translations/${encodeURIComponent(id)}/cancel`, undefined, `cancel-${id}`);
    },
    createGeneration(args: { model: string; text: string; avatar?: string; idempotencyKey: string; metadata?: Record<string, unknown> }) {
      const body: Record<string, unknown> = { model: args.model, input: { text: args.text } };
      if (args.avatar) body.avatar = args.avatar;
      if (args.metadata) body.metadata = args.metadata;
      return request<SignGeneration>("POST", "/sign/generations", body, args.idempotencyKey);
    },
    getGeneration(id: string) {
      return request<SignGeneration>("GET", `/sign/generations/${encodeURIComponent(id)}`);
    },
    sendFeedback(args: { segment_id: string; rating: "good" | "bad"; correction?: string; comment?: string }) {
      return request<{ id: string; object: "feedback"; segment_id: string; created_at: number }>("POST", "/feedback", args);
    },
    getUsage(startTime: number) {
      return request<UsageReport>("GET", `/usage?start_time=${Math.floor(startTime)}`);
    },
  };
}

export type SignSpeak = ReturnType<typeof createSignSpeak>;
