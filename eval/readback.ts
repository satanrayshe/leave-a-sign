/**
 * Read-back test for replies: English reply -> Sign-Speak avatar video -> IRIS 5 -> English.
 * Stores every response in eval/readback/. Paid: about 0.2 credits per reply.
 *
 *   SIGN_SPEAK_API_KEY=... npx tsx eval/readback.ts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { READBACK_MODEL } from "../lib/desk";
import { createSignSpeak } from "../lib/signspeak";

const here = dirname(fileURLToPath(import.meta.url));
const replies: Array<{ id: string; avatar: string; text: string }> = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8")).replies;
const apiKey = process.env.SIGN_SPEAK_API_KEY;
if (!apiKey) throw new Error("Set SIGN_SPEAK_API_KEY");
const api = createSignSpeak({ apiKey });
const dir = join(here, "readback");
mkdirSync(dir, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function one(reply: { id: string; avatar: string; text: string }) {
  const file = join(dir, `${reply.id}.json`);
  if (existsSync(file)) return;
  let gen = await api.createGeneration({ model: "slg.3.md", text: reply.text, avatar: reply.avatar, idempotencyKey: `eval-readback-${reply.id}` });
  while (gen.status === "queued" || gen.status === "in_progress") {
    await sleep(3000);
    gen = await api.getGeneration(gen.id);
  }
  if (gen.status !== "completed" || !gen.output?.url) throw new Error(`${reply.id}: generation ${gen.status}`);
  let tx = await api.createTranslation({ model: READBACK_MODEL, input: { url: gen.output.url }, idempotencyKey: `eval-readback-tx-${reply.id}` });
  while (tx.status === "queued" || tx.status === "in_progress") {
    await sleep(3000);
    tx = await api.getTranslation(tx.id);
  }
  // The signed link in output.url expires and is not worth keeping.
  writeFileSync(file, JSON.stringify({ reply, generation: { ...gen, output: { ...gen.output, url: "(expired link removed)" } }, translation: tx }, null, 1) + "\n");
  console.log(reply.id, tx.status, tx.confidence?.toFixed(3), JSON.stringify(tx.text));
}

void (async () => {
  for (const r of replies) await one(r);
})();
