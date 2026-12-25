/**
 * Replay mode: when no SIGN_SPEAK_API_KEY is set, the bundled sample clips answer
 * with the responses the live API gave when we recorded them (eval/runs). Nothing is
 * invented: a clip we never ran, or an upload, fails with a clear message.
 */
import recorded from "./fixtures/recorded.json";
import { SignSpeakError, type SignGeneration, type SignSpeak, type SignTranslation, type UsageReport } from "./signspeak";

type Recorded = Pick<SignTranslation, "id" | "model" | "status" | "text" | "confidence" | "segments" | "usage" | "error" | "created_at" | "completed_at">;
const table = recorded as unknown as Record<string, Record<string, Recorded>>;

const FALLBACK = ["iris.5.gaze", "iris.5.glance", "iris.5.glimpse"];

const NEEDS_KEY = "Replay mode: set SIGN_SPEAK_API_KEY to translate your own videos.";

function shape(id: string, r: Recorded | undefined, model: string): SignTranslation {
  const now = Math.floor(Date.now() / 1000);
  if (!r) {
    return { id, object: "sign.translation", model, status: "failed", created_at: now, started_at: now, completed_at: now, text: null, confidence: null, segments: [], usage: null, metadata: null, error: { type: "invalid_request_error", code: "replay_mode", message: NEEDS_KEY } };
  }
  return { ...r, id, object: "sign.translation", started_at: r.created_at, metadata: null };
}

export function createReplay(): SignSpeak {
  return {
    async createTranslation(args) {
      const sample = String(args.metadata?.sample ?? "none");
      // If this clip was never run on the requested model, answer with a model it was run on.
      const model = table[sample]?.[args.model] ? args.model : (FALLBACK.find((m) => table[sample]?.[m]) ?? args.model);
      return shape(`replay__${sample}__${model}`, table[sample]?.[model], model);
    },
    async getTranslation(id) {
      const [, sample, model] = id.split("__");
      return shape(id, table[sample]?.[model], model ?? "unknown");
    },
    async cancelTranslation(id) {
      return this.getTranslation(id);
    },
    async createGeneration(): Promise<SignGeneration> {
      throw new SignSpeakError(403, "replay_mode", "Replay mode: set SIGN_SPEAK_API_KEY to make ASL reply videos.");
    },
    async getGeneration(): Promise<SignGeneration> {
      throw new SignSpeakError(404, "replay_mode", NEEDS_KEY);
    },
    async sendFeedback(args) {
      return { id: "replay_feedback", object: "feedback" as const, segment_id: args.segment_id, created_at: Math.floor(Date.now() / 1000) };
    },
    async getUsage(): Promise<UsageReport> {
      return { data: [], quota: { input_seconds: { limit_seconds: null, used_seconds: 0 }, period: "replay" } };
    },
  };
}
