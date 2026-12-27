/**
 * Signed instruction clips for the signer's page: English -> Sign-Speak avatar video ->
 * IRIS 5 Gaze -> English. A clip is kept only if every fact listed for it in manifest.json
 * (written before any clip was made) comes back. Each instruction gets at most two tries,
 * the second with the alternative wording. Every call is paid, so the script stops when
 * the spend since it started reaches MAX_CREDITS.
 *
 *   SIGN_SPEAK_API_KEY=... npx tsx eval/instructions.ts <folder for the videos>
 *
 * Stores every response in eval/instructions/.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_MODEL } from "../lib/desk";
import { createSignSpeak } from "../lib/signspeak";
import { lostFacts } from "./stats";

const MAX_CREDITS = Number(process.env.MAX_CREDITS ?? 1.5);
/** Room kept for one more try, so the limit is not crossed part-way through it. */
const ONE_TRY = Number(process.env.ONE_TRY ?? 0.35);

const here = dirname(fileURLToPath(import.meta.url));
const items: Array<{ id: string; avatar: string; texts: string[]; facts: string[] }> = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8")).instructions;
const apiKey = process.env.SIGN_SPEAK_API_KEY;
if (!apiKey) throw new Error("Set SIGN_SPEAK_API_KEY");
const videoDir = process.argv[2];
if (!videoDir) throw new Error("Give a folder for the videos");
const api = createSignSpeak({ apiKey });
const dir = join(here, "instructions");
mkdirSync(dir, { recursive: true });
mkdirSync(videoDir, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function spent(): Promise<number> {
  const report = await api.getUsage(Date.now() / 1000 - 30 * 86400);
  return report.data.reduce((sum, row) => sum + (typeof row.credits === "number" ? row.credits : 0), 0);
}

async function attempt(id: string, n: number, avatar: string, text: string, facts: string[]) {
  const file = join(dir, `${id}-try${n}.json`);
  if (existsSync(file)) {
    const old = JSON.parse(readFileSync(file, "utf8")) as { text: string; lost: string[] };
    if (old.text !== text) throw new Error(`${id} try ${n}: the stored result is for another wording. Remove ${file} to run it again.`);
    return old;
  }
  // The wording is part of the key, so a changed text is a new job and not a replay of the old one.
  const key = createHash("sha256").update(text).digest("hex").slice(0, 12);
  let gen = await api.createGeneration({ model: "slg.3.md", text, avatar, idempotencyKey: `instructions-${id}-${n}-${key}` });
  while (gen.status === "queued" || gen.status === "in_progress") {
    await sleep(3000);
    gen = await api.getGeneration(gen.id);
  }
  if (gen.status !== "completed" || !gen.output?.url) throw new Error(`${id}: generation ${gen.status}`);
  const video = await fetch(gen.output.url);
  if (!video.ok) throw new Error(`${id}: video ${video.status}`);
  writeFileSync(join(videoDir, `${id}-try${n}.raw.mp4`), Buffer.from(await video.arrayBuffer()));
  let tx = await api.createTranslation({ model: DEFAULT_MODEL, input: { url: gen.output.url }, idempotencyKey: `instructions-tx-${id}-${n}-${key}` });
  while (tx.status === "queued" || tx.status === "in_progress") {
    await sleep(3000);
    tx = await api.getTranslation(tx.id);
  }
  const lost = lostFacts(tx.text ?? "", facts);
  // The signed link in output.url expires and is not worth keeping.
  const record = { id, try: n, text, facts, lost, generation: { ...gen, output: { ...gen.output, url: "(expired link removed)" } }, translation: tx };
  writeFileSync(file, JSON.stringify(record, null, 1) + "\n");
  console.log(id, `try ${n}`, tx.status, tx.confidence?.toFixed(3), JSON.stringify(tx.text), lost.length ? `LOST ${JSON.stringify(lost)}` : "kept");
  return record;
}

void (async () => {
  const before = await spent();
  console.log("credits before", before.toFixed(3));
  for (const item of items) {
    for (let n = 1; n <= 2; n++) {
      const used = (await spent()) - before;
      if (used + ONE_TRY > MAX_CREDITS && !existsSync(join(dir, `${item.id}-try${n}.json`))) {
        console.log(item.id, `try ${n} not run: ${used.toFixed(3)} credits used`);
        break;
      }
      const r = await attempt(item.id, n, item.avatar, item.texts[n - 1], item.facts);
      if (!r.lost.length) break;
    }
  }
  await sleep(5000);
  const after = await spent();
  console.log("credits after", after.toFixed(3), "used", (after - before).toFixed(3));
})();
