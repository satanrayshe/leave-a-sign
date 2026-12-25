// Copies the sample clips into public/ and the recorded IRIS responses for them into
// lib/fixtures/recorded.json. The app uses these for the seeded inbox and for replay mode.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const SAMPLES = ["v01", "v02", "v03", "v04", "v05", "e10", "x04", "e09", "e01", "h02-hands-cut", "h01-dark", "h05-blur"];
const MODELS = ["iris.5.glance", "iris.5.gaze", "iris.5.glimpse"];

rmSync(join(root, "public", "samples"), { recursive: true, force: true });
mkdirSync(join(root, "public", "samples"), { recursive: true });
const recorded = {};
for (const id of SAMPLES) {
  copyFileSync(join(here, "clips", `${id}.mp4`), join(root, "public", "samples", `${id}.mp4`));
  recorded[id] = {};
  for (const model of MODELS) {
    const file = join(here, "runs", `${id}__${model}__r1.json`);
    if (!existsSync(file)) continue;
    const r = JSON.parse(readFileSync(file, "utf8")).response;
    recorded[id][model] = { id: r.id, model: r.model, status: r.status, text: r.text, confidence: r.confidence, segments: r.segments, usage: r.usage, error: r.error, created_at: r.created_at, completed_at: r.completed_at };
  }
}
writeFileSync(join(root, "lib", "fixtures", "recorded.json"), JSON.stringify(recorded, null, 1) + "\n");
console.log("fixtures for", Object.keys(recorded).join(", "));
