import { describe, expect, it, vi } from "vitest";
import { createSignSpeak, SignSpeakError } from "@/lib/signspeak";

function client(responses: Array<() => Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("unexpected call");
    return next();
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  const api = createSignSpeak({ apiKey: "s8k_sk_test", fetchImpl, sleep: async (ms) => void sleeps.push(ms) });
  return { api, calls, sleeps };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const err = (status: number, code: string, headers: Record<string, string> = {}) => json(status, { error: { type: "x", code, message: code }, request_id: "req_1" }, headers);

describe("Sign-Speak client", () => {
  it("sends the key as a bearer token and an idempotency key on create", async () => {
    const { api, calls } = client([json(202, { id: "slrtx_1", status: "queued" })]);
    await api.createTranslation({ model: "iris.5.glance", input: { url: "https://example.org/a.mp4" }, hint: "Dr. Okafor", idempotencyKey: "t1-iris.5.glance" });
    const h = calls[0].init.headers as Record<string, string>;
    expect(calls[0].url).toBe("https://api.sign-speak.com/v1/sign/translations");
    expect(h.Authorization).toBe("Bearer s8k_sk_test");
    expect(h["Idempotency-Key"]).toBe("t1-iris.5.glance");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ model: "iris.5.glance", input: { url: "https://example.org/a.mp4" }, hint: "Dr. Okafor" });
  });

  it("retries 503 and rate limits, waiting at least Retry-After", async () => {
    const { api, calls, sleeps } = client([err(503, "overloaded"), err(429, "rate_limited", { "retry-after": "7" }), json(200, { id: "slrtx_1", status: "completed" })]);
    const tx = await api.getTranslation("slrtx_1");
    expect(tx.status).toBe("completed");
    expect(calls).toHaveLength(3);
    expect(sleeps[1]).toBeGreaterThanOrEqual(7000);
  });

  it("does not retry when the quota or the credit is used up", async () => {
    const { api, calls } = client([err(429, "quota_exceeded")]);
    await expect(api.getTranslation("slrtx_1")).rejects.toMatchObject({ status: 429, code: "quota_exceeded", requestId: "req_1" });
    expect(calls).toHaveLength(1);
    const c2 = client([err(402, "insufficient_credits")]);
    await expect(c2.api.createGeneration({ model: "slg.3.md", text: "Hi", idempotencyKey: "k" })).rejects.toBeInstanceOf(SignSpeakError);
    expect(c2.calls).toHaveLength(1);
  });

  it("never retries a POST that has no idempotency key, so nothing is billed twice", async () => {
    const { api, calls } = client([err(503, "overloaded")]);
    await expect(api.sendFeedback({ segment_id: "seg_1", rating: "bad", correction: "Friday" })).rejects.toMatchObject({ code: "overloaded" });
    expect(calls).toHaveLength(1);
  });

  it("gives up after the retry budget", async () => {
    const { api, calls } = client([err(500, "internal_error"), err(500, "internal_error"), err(500, "internal_error"), err(500, "internal_error")]);
    await expect(api.getGeneration("slggen_1")).rejects.toMatchObject({ status: 500 });
    expect(calls).toHaveLength(4);
  });

  it("asks usage for a start time and encodes ids in paths", async () => {
    const { api, calls } = client([json(200, { data: [], quota: { input_seconds: { limit_seconds: 36000, used_seconds: 12 }, period: "rolling_30d" } }), json(200, { id: "x" })]);
    await api.getUsage(1798000000.9);
    await api.getTranslation("a/b");
    expect(calls[0].url).toContain("/usage?start_time=1798000000");
    expect(calls[1].url).toContain("/sign/translations/a%2Fb");
  });
});
