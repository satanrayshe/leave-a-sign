// Cuts the eval clips from the two USDA source videos listed in manifest.json (Wikimedia Commons lists
// them as public domain). The clips are not committed: the presenters were not asked. See CLIPS.md.
// Needs ffmpeg on PATH. Usage: node eval/make-clips.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));
const cache = join(here, ".sources");
mkdirSync(cache, { recursive: true });
mkdirSync(join(here, "clips"), { recursive: true });

for (const [name, src] of Object.entries(manifest.sources)) {
  if (src.generated) continue; // avatar clips are committed as they came from the API
  const file = join(cache, `${name}.webm`);
  if (existsSync(file)) continue;
  console.log("downloading", src.url);
  const res = await fetch(src.url, { headers: { "User-Agent": "leave-a-sign-eval/1.0" } });
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

for (const clip of manifest.clips) {
  if (manifest.sources[clip.source].generated) continue;
  const out = join(here, "clips", `${clip.id}.mp4`);
  // Burned-in English captions are masked so the model can only read the signing.
  const vf = [manifest.mask, clip.filter].filter(Boolean).join(",");
  execFileSync("ffmpeg", [
    "-v", "error", "-y",
    "-ss", String(clip.start), "-to", String(clip.end),
    "-i", join(cache, `${clip.source}.webm`),
    "-vf", vf, "-an",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    out,
  ]);
  console.log("wrote", clip.id);
}
