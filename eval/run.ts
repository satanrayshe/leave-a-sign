/**
 * Sends the eval clips to the live Sign-Speak API and stores every raw response.
 *
 *   SIGN_SPEAK_API_KEY=... npx tsx eval/run.ts --models iris.5.glance --repeats 5
 *   npx tsx eval/run.ts --models iris.5.gaze,slr.4.md --repeats 1 --only e01,e02
 *   npx tsx eval/run.ts --models iris.5.glance --repeats 1 --hint --kind clean
 *
 * Runs that already have a file in eval/runs are skipped, so the command is safe to repeat.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createSignSpeak, type SignTranslation } from "../lib/signspeak";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : args[i + 1] ?? "";
};
const models = (flag("models") ?? "iris.5.glance").split(",");
const repeats = Number(flag("repeats") ?? 1);
const only = flag("only")?.split(",");
const kind = flag("kind");
const useHint = args.includes("--hint");
/** The vocabulary a food-safety helpline would put in its desk settings. */
const HINT =
  "Food safety helpline. Terms: E. coli O157:H7, Escherichia coli, hemolytic uremic syndrome (HUS), Campylobacter, campylobacteriosis, Guillain-Barre syndrome, USDA Meat and Poultry Hotline, Ask Karen.";

const apiKey = process.env.SIGN_SPEAK_API_KEY;
if (!apiKey) throw new Error("Set SIGN_SPEAK_API_KEY");
const api = createSignSpeak({ apiKey });
const runsDir = join(here, "runs");
mkdirSync(runsDir, { recursive: true });

type Job = { clip: string; model: string; rep: number; file: string };
const jobs: Job[] = [];
for (const clip of manifest.clips) {
  if (only && !only.includes(clip.id)) continue;
  if (kind && clip.kind !== kind) continue;
  for (const model of models)
    for (let rep = 1; rep <= repeats; rep++) {
      const file = join(runsDir, `${clip.id}__${model}${useHint ? "__hint" : ""}__r${rep}.json`);
      if (!existsSync(file)) jobs.push({ clip: clip.id, model, rep, file });
    }
}
console.log(`${jobs.length} runs to do`);

async function runOne(job: Job) {
  const data = readFileSync(join(here, "clips", `${job.clip}.mp4`)).toString("base64");
  const t0 = Date.now();
  let tx: SignTranslation = await api.createTranslation({
    model: job.model,
    input: { data, mime_type: "video/mp4" },
    hint: useHint ? HINT : undefined,
    idempotencyKey: randomUUID(),
  });
  while (tx.status === "queued" || tx.status === "in_progress") {
    await new Promise((r) => setTimeout(r, 3000));
    tx = await api.getTranslation(tx.id);
  }
  const out = { clip: job.clip, requested_model: job.model, hint: useHint ? HINT : null, repeat: job.rep, wall_seconds: (Date.now() - t0) / 1000, response: tx };
  writeFileSync(job.file, JSON.stringify(out, null, 2));
  console.log(job.clip, job.model, `r${job.rep}`, tx.status, tx.confidence?.toFixed(3) ?? "null", JSON.stringify((tx.text ?? "").slice(0, 90)));
}

const queue = [...jobs];
void Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try {
        await runOne(job);
      } catch (e) {
        console.error("FAILED", job.clip, job.model, e instanceof Error ? e.message : e);
      }
    }
  }),
);
