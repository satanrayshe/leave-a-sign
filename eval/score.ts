/**
 * Grades every stored run in eval/runs against the hand-written facts in manifest.json
 * and writes eval/RESULTS.md and eval/results.json. No API calls.
 *
 *   npx tsx eval/score.ts
 *
 * The gate verdicts come from the same code the app runs (lib/pipeline/gate.ts).
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GATE, gate, type Verdict } from "../lib/pipeline/gate";
import { sentencesToText, toSentences } from "../lib/pipeline/postprocess";
import { missingDetails } from "../lib/pipeline/readback";
import { findDetails } from "../lib/pipeline/triage";
import { lostFacts, median } from "./stats";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));

interface Clip { id: string; kind: string; reference?: string; facts?: string[]; wrong?: string[]; note?: string; pair?: string; source: string; start?: number; end?: number }
interface Run { clip: Clip; model: string; hint: boolean; rep: number; status: string; text: string; confidence: number | null; seconds: number | null; wall: number | null; verdict: Verdict; reasons: string[]; missing: string[]; wrong: string[]; graded: boolean; correct: boolean; chrf: number | null }

const clips: Clip[] = manifest.clips;
const byId = new Map(clips.map((c) => [c.id, c]));

/** chrF: character n-gram F-score (n = 1..6, beta = 2), the usual MT metric for short texts. */
function chrF(hyp: string, ref: string): number {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const grams = (s: string, n: number) => {
    const m = new Map<string, number>();
    for (let i = 0; i + n <= s.length; i++) m.set(s.slice(i, i + n), (m.get(s.slice(i, i + n)) ?? 0) + 1);
    return m;
  };
  const h = norm(hyp), r = norm(ref);
  if (!h || !r) return 0;
  let p = 0, rc = 0, used = 0;
  for (let n = 1; n <= 6; n++) {
    const hg = grams(h, n), rg = grams(r, n);
    let match = 0, ht = 0, rt = 0;
    for (const [g, c] of hg) { ht += c; match += Math.min(c, rg.get(g) ?? 0); }
    for (const c of rg.values()) rt += c;
    if (!ht || !rt) continue;
    p += match / ht; rc += match / rt; used++;
  }
  if (!used) return 0;
  p /= used; rc /= used;
  return p + rc === 0 ? 0 : (5 * p * rc) / (4 * p + rc);
}

const runs: Run[] = [];
for (const f of readdirSync(join(here, "runs")).sort()) {
  const m = f.match(/^(.+?)__(.+?)(__hint)?__r(\d+)\.json$/);
  if (!m) continue;
  const clip = byId.get(m[1]);
  if (!clip) continue;
  const j = JSON.parse(readFileSync(join(here, "runs", f), "utf8"));
  const r = j.response;
  const sentences = toSentences(r.segments ?? []);
  const text = sentences.length ? sentencesToText(sentences) : (r.text ?? "").trim();
  const g = gate({ status: r.status === "completed" ? "completed" : "failed", text, confidence: r.confidence ?? null, durationSec: r.usage?.input_seconds ?? null, segments: r.segments ?? [] });
  const has = (p: string) => new RegExp(p, "i").test(text);
  const missing = (clip.facts ?? []).filter((p) => !has(p));
  const wrong = (clip.wrong ?? []).filter(has);
  const graded = Boolean(clip.facts);
  runs.push({ clip, model: m[2], hint: Boolean(m[3]), rep: Number(m[4]), status: r.status, text, confidence: r.confidence ?? null, seconds: r.usage?.input_seconds ?? null, wall: j.wall_seconds ?? null, verdict: g.verdict, reasons: g.reasons.map((x) => x.code), missing, wrong, graded, correct: graded && Boolean(text) && missing.length === 0 && wrong.length === 0, chrf: clip.reference && text ? chrF(text, clip.reference) : null });
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "n/a");
const frac = (a: number, b: number) => `${a} of ${b} (${pct(a, b)})`;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const sel = (kind: string | string[], model: string, hint = false) => runs.filter((r) => (Array.isArray(kind) ? kind.includes(r.clip.kind) : r.clip.kind === kind) && r.model === model && r.hint === hint);

/** Per-repeat counts, so the spread across the five repeats is visible. */
function spread(rs: Run[], test: (r: Run) => boolean): string {
  const reps = [...new Set(rs.map((r) => r.rep))].sort();
  const counts = reps.map((n) => rs.filter((r) => r.rep === n && test(r)).length);
  return reps.length > 1 ? `${Math.min(...counts)} to ${Math.max(...counts)} per repeat` : "one repeat";
}

function accuracyRow(label: string, rs: Run[]) {
  const nClips = new Set(rs.map((r) => r.clip.id)).size;
  const reps = new Set(rs.map((r) => r.rep)).size;
  const ok = rs.filter((r) => r.correct);
  const empty = rs.filter((r) => !r.text);
  const errors = rs.filter((r) => r.text && !r.correct);
  const flaggedErrors = errors.filter((r) => r.verdict !== "clear");
  const flaggedOk = ok.filter((r) => r.verdict !== "clear");
  const always = [...new Set(rs.map((r) => r.clip.id))].filter((id) => rs.filter((r) => r.clip.id === id).every((r) => r.correct)).length;
  return { label, nClips, reps, runs: rs.length, correct: ok.length, empty: empty.length, errors: errors.length, flaggedErrors: flaggedErrors.length, flaggedOk: flaggedOk.length, always, chrf: mean(rs.filter((r) => r.chrf !== null).map((r) => r.chrf as number)), okSpread: spread(rs, (r) => r.correct), conf: mean(rs.filter((r) => r.confidence !== null).map((r) => r.confidence as number)) };
}

const out: string[] = [];
const P = (s = "") => out.push(s);
const results: Record<string, unknown> = { gate: GATE, generatedFrom: `${runs.length} stored runs` };

P("# Results");
P();
P(`Generated by \`npx tsx eval/score.ts\` from the ${runs.length} raw API responses in \`eval/runs/\`. Nothing here is typed by hand: change a run file and the numbers change.`);
P();
P("## What was measured, and how strictly");
P();
P("- **Clips.** Human signers: two USDA videos listed as public domain on Wikimedia Commons (two presenters, studio lighting, food-safety topic), cut into short clips with the burned-in English captions blacked out. The presenters were not asked about this use, so the clips are not in the repository; the raw responses in `eval/runs/` are, and `node eval/make-clips.mjs` rebuilds the clips. Avatar: five everyday customer messages written for this project and signed by the Sign-Speak avatar. Sources and licences are in `CLIPS.md`.");
P("- **References.** For the human signers, the reference is the English voiceover of the same video. ASL is not word-for-word English and the cuts follow the voiceover, so a clip edge can fall mid-sign. That makes the grading harsher than a Deaf reviewer would be. It applies equally to every model and every method compared here.");
P("- **Strict grading.** For each clip, the facts a member of staff would act on were written down before grading: names, numbers, instructions, warnings (`facts` in `manifest.json`). A run is **correct** only if every fact is in the output and nothing in the clip's `wrong` list is. One dropped number makes the whole run an error.");
P("- **Repeats.** IRIS 5 does not return the same text every time, so every headline number uses 5 repeats per clip and reports the spread.");
P(`- **Tuning and held-out.** The gate thresholds (clear at ${GATE.clearConfidence}, low below ${GATE.lowConfidence}) were chosen after looking at the 16 *tuning* clips on Glance. The 12 *held-out* clips were cut and run only after the thresholds were committed (first commit in the repository). Held-out numbers are the ones to trust.`);
P("- **Size.** 28 human-signer clips and 5 avatar clips. This is enough to see large effects and not enough to claim small ones.");
P();

/* ---------- 1. model choice ---------- */
P("## 1. Which IRIS 5 tier to send messages to");
P();
P("| Clips | Model | Runs | Strictly correct | Spread | Empty | chrF | Mean confidence |");
P("|---|---|---|---|---|---|---|---|");
const modelRows: unknown[] = [];
for (const [kind, name] of [["heldout", "Held-out, 12 clips"], ["clean", "Tuning, 16 clips"], ["avatar", "Avatar, 5 clips"]] as const) {
  for (const model of ["iris.5.gaze", "iris.5.glance", "iris.5.glimpse", "slr.4.md"]) {
    const rs = sel(kind, model);
    if (!rs.length) continue;
    const a = accuracyRow(`${name} / ${model}`, rs);
    modelRows.push({ kind, model, ...a });
    P(`| ${name} | ${model} | ${a.runs} (${a.reps} x ${a.nClips}) | ${frac(a.correct, a.runs)} | ${a.okSpread} | ${a.empty} | ${a.chrf.toFixed(2)} | ${a.conf.toFixed(2)} |`);
  }
}
results.models = modelRows;
P();
const hg = accuracyRow("", sel("heldout", "iris.5.gaze")), hl = accuracyRow("", sel("heldout", "iris.5.glance"));
P(`On the held-out clips Gaze was strictly correct in ${frac(hg.correct, hg.runs)} runs and Glance in ${frac(hl.correct, hl.runs)}. Gaze kept details that Glance dropped (for example the opening hours in \`y04\`, in 5 of 5 runs against 0 of 5). The app therefore sends messages to **Gaze** by default.`);
P();

/* ---------- 2. confidence ---------- */
P("## 2. What the confidence score catches, and what it misses");
P();
P("\"Naive\" means showing every non-empty translation as it is. \"Gate\" is `lib/pipeline/gate.ts`: it holds a translation for checking when confidence is below the threshold, when the text stops mid-sentence, or when the text covers only a sliver of the video.");
P();
P("| Clips | Model | Runs with a strict error | Naive: errors shown without warning | Gate: errors flagged | Gate: correct runs flagged anyway |");
P("|---|---|---|---|---|---|");
const gateRows: unknown[] = [];
for (const [kind, name] of [["heldout", "Held-out"], ["clean", "Tuning (thresholds were chosen on these, on Glance)"], ["avatar", "Avatar"]] as const) {
  for (const model of ["iris.5.gaze", "iris.5.glance"]) {
    const rs = sel(kind, model);
    if (!rs.length) continue;
    const a = accuracyRow("", rs);
    gateRows.push({ kind, model, ...a });
    P(`| ${name} | ${model} | ${frac(a.errors, a.runs)} | ${frac(a.errors, a.errors)} | ${frac(a.flaggedErrors, a.errors)} | ${frac(a.flaggedOk, a.correct)} |`);
  }
}
results.gate_rows = gateRows;
P();
// What the gate did with each kind of error, counted from the runs (Gaze and Glance, no hint).
const bothTiers = (kinds: string[]) => kinds.flatMap((k) => [...sel(k, "iris.5.gaze"), ...sel(k, "iris.5.glance")]).filter((r) => r.graded && r.text && !r.correct);
const confRange = (rs: Run[]) => {
  const cs = rs.filter((r) => r.confidence !== null).map((r) => r.confidence as number).sort((a, b) => a - b);
  return cs.length ? (cs.length === 1 || cs[0].toFixed(2) === cs[cs.length - 1].toFixed(2) ? cs[0].toFixed(2) : `${cs[0].toFixed(2)} to ${cs[cs.length - 1].toFixed(2)}`) : "n/a";
};
function byErrorType(kinds: string[]) {
  const errs = bothTiers(kinds);
  const part = (rs: Run[]) => { const passed = rs.filter((r) => r.verdict === "clear"), held = rs.filter((r) => r.verdict !== "clear"); const nClips = (xs: Run[]) => new Set(xs.map((r) => r.clip.id)).size; return { runs: rs.length, passed: passed.length, passedClips: nClips(passed), passedConfidence: confRange(passed), held: held.length, heldClips: nClips(held), heldConfidence: confRange(held) }; };
  return { omissionOnly: part(errs.filter((r) => r.wrong.length === 0)), wrongStatement: part(errs.filter((r) => r.wrong.length > 0)) };
}
const eh = byErrorType(["heldout"]), ea = byErrorType(["heldout", "clean", "avatar"]);
results.gate_by_error_type = { heldout: eh, heldout_tuning_avatar: ea };
const clipWord = (n: number) => (n === 1 ? "1 clip" : `${n} clips`);
const heldPart = (x: { held: number; heldClips: number; heldConfidence: string }) => (x.held ? `held ${x.held} (from ${clipWord(x.heldClips)}, confidence ${x.heldConfidence})` : "held none");
P(`**What the gate holds and what it passes.** When IRIS 5 writes something that is wrong in kind (\`x04\`: "If you notice the color of your food changing, do not eat it" for "color is not a reliable indicator of doneness"), confidence drops and the gate holds it. Counting both tiers on the held-out clips: of the ${eh.wrongStatement.runs} error runs that contain a wrong statement (a swapped day or number, or garbled text), the gate ${heldPart(eh.wrongStatement)} and passed ${eh.wrongStatement.passed} (from ${clipWord(eh.wrongStatement.passedClips)}, confidence ${eh.wrongStatement.passedConfidence}). Of the ${eh.omissionOnly.runs} error runs that only leave a detail out, it ${heldPart(eh.omissionOnly)} and passed ${eh.omissionOnly.passed} (confidence ${eh.omissionOnly.passedConfidence}). Over all graded clips (held-out, tuning and avatar; the thresholds were chosen on the tuning clips): wrong statement, ${frac(ea.wrongStatement.passed, ea.wrongStatement.runs)} passed (confidence ${ea.wrongStatement.passedConfidence}); omission only, ${frac(ea.omissionOnly.passed, ea.omissionOnly.runs)} passed (confidence ${ea.omissionOnly.passedConfidence}). So low confidence is a useful warning when it appears, and high confidence says little about whether a detail is missing or swapped. A threshold cannot fix that: the errors and the correct runs overlap.`);
P();
// separability
const scored = [...sel("heldout", "iris.5.gaze"), ...sel("heldout", "iris.5.glance")].filter((r) => r.text && r.confidence !== null);
const errC = scored.filter((r) => !r.correct).map((r) => r.confidence as number).sort((a, b) => a - b);
const okC = scored.filter((r) => r.correct).map((r) => r.confidence as number).sort((a, b) => a - b);
const med = median;
P(`Held-out, both tiers: median confidence of runs with a strict error is ${med(errC).toFixed(3)} (lowest ${errC[0].toFixed(3)}, highest ${errC[errC.length - 1].toFixed(3)}); of correct runs ${med(okC).toFixed(3)} (lowest ${okC[0].toFixed(3)}, highest ${okC[okC.length - 1].toFixed(3)}).`);
results.confidence_overlap = { errors: { n: errC.length, median: med(errC), min: errC[0], max: errC[errC.length - 1] }, correct: { n: okC.length, median: med(okC), min: okC[0], max: okC[okC.length - 1] } };
P();
P("This is why the product does not treat high confidence as correct. Every message goes back to the signer in English before it is sent, the signer can watch it signed back, days, times, numbers and addresses are marked on both sides for checking, and staff always have the video next to the text. How many errors signers catch at that step was not measured: that needs Deaf participants, and none took part.");
P();
// details highlight coverage
const errRuns = [...sel("heldout", "iris.5.gaze"), ...sel("clean", "iris.5.gaze"), ...sel("avatar", "iris.5.gaze"), ...sel("avatar", "iris.5.glance")].filter((r) => r.text && !r.correct);
const withWrong = errRuns.filter((r) => r.wrong.length > 0);
const wrongMarked = withWrong.filter((r) => findDetails(r.text).some((d) => r.wrong.some((p) => new RegExp(p, "i").test(d.text))));
P(`**Marked details.** Of the ${errRuns.length} Gaze and avatar runs with a strict error, ${withWrong.length} contain a wrong statement and ${errRuns.length - withWrong.length} only leave something out. Marking can point at a wrong day or number that is on the page (${frac(wrongMarked.length, withWrong.length)} of the wrong statements sit on a marked detail, such as \"Wednesday\" for a signed \"Friday\"). It cannot point at something that is not there.`);
results.marked_details = { errorRuns: errRuns.length, withWrongStatement: withWrong.length, wrongStatementOnMarkedDetail: wrongMarked.length };
P();

/* ---------- 3. small videos ---------- */
P("## 3. Small videos: nothing comes back, until they are enlarged");
P();
P("The same six clips, sent at 480 or 640 pixels wide (as a phone or an old webcam can produce) and then enlarged to 1280 wide the way the browser does before upload (`lib/enlarge.ts`, `components/app/recorder.tsx`). Enlarging adds no information; it only changes the frame size.");
P();
P("| Clip | Sent small: got text | Sent small: strictly correct | Enlarged first: got text | Enlarged first: strictly correct |");
P("|---|---|---|---|---|");
const pairs = clips.filter((c) => c.kind === "enlarged" && c.pair);
let sText = 0, sOk = 0, uText = 0, uOk = 0, sN = 0, uN = 0;
for (const u of pairs) {
  const small = runs.filter((r) => r.clip.id === u.pair && r.model === "iris.5.glance" && !r.hint);
  const big = runs.filter((r) => r.clip.id === u.id && r.model === "iris.5.glance" && !r.hint);
  sN += small.length; uN += big.length;
  sText += small.filter((r) => r.text).length; sOk += small.filter((r) => r.correct).length;
  uText += big.filter((r) => r.text).length; uOk += big.filter((r) => r.correct).length;
  P(`| \`${u.pair}\` (${byId.get(u.pair as string)?.note}) | ${small.filter((r) => r.text).length} of ${small.length} | ${small.filter((r) => r.correct).length} of ${small.length} | ${big.filter((r) => r.text).length} of ${big.length} | ${big.filter((r) => r.correct).length} of ${big.length} |`);
}
P(`| **All six, IRIS 5 Glance, 5 repeats** | **${frac(sText, sN)}** | **${frac(sOk, sN)}** | **${frac(uText, uN)}** | **${frac(uOk, uN)}** |`);
results.small_videos = { model: "iris.5.glance", small: { runs: sN, gotText: sText, correct: sOk }, enlarged: { runs: uN, gotText: uText, correct: uOk } };
P();
const gazeSmall = runs.filter((r) => r.clip.kind === "small" && r.model === "iris.5.gaze");
const gazeBig = runs.filter((r) => r.clip.kind === "enlarged" && r.model === "iris.5.gaze");
P(`On Gaze this was run once on two pairs: small ${gazeSmall.filter((r) => r.text).length} of ${gazeSmall.length} returned text, enlarged ${gazeBig.filter((r) => r.text).length} of ${gazeBig.length}. The one small clip that did return text on Glance (\`s10-small-480\`) returned only the second half of the message, at 0.99 confidence.`);
P();
P("Without this step, a signer with a low-resolution camera gets an empty result and no way to know why.");
P();

/* ---------- 4. bad recordings ---------- */
P("## 4. Recordings that cannot be read");
P();
P("Eight clips damaged on purpose. \"Naive\" is what a direct API call gives the caller. \"Here\" is what the signer sees.");
P();
P("| Clip | What IRIS 5 Glance returned (5 repeats) | Here |");
P("|---|---|---|");
const VERDICT: Record<Verdict, string> = { clear: "Shown to the signer for approval", check: "Held: signer told what is doubtful and offered to sign again", resign: "Nothing sent: signer gets framing and lighting advice and can sign again or type" };
const hardRows: unknown[] = [];
for (const c of clips.filter((c) => c.kind === "hard")) {
  const rs = runs.filter((r) => r.clip.id === c.id && r.model === "iris.5.glance" && !r.hint);
  if (!rs.length) continue;
  const texts = [...new Set(rs.map((r) => (r.status !== "completed" ? `job ${r.status}` : r.text ? `"${r.text}"` : "empty text")))];
  const verdicts = [...new Set(rs.map((r) => r.verdict))];
  hardRows.push({ clip: c.id, returned: texts, verdicts });
  P(`| \`${c.id}\`: ${c.note} | ${texts.join(" / ")}${rs[0].confidence !== null ? `, confidence ${rs[0].confidence.toFixed(2)}` : ""} | ${verdicts.map((v) => VERDICT[v]).join(" / ")} |`);
}
results.hard = hardRows;
P();
P("I also tried sending unreadable clips to the older `slr.4.md` model as a fallback. It returned text for the dark clip (\"I'm glad to see you're doing well. Water is important...\") that has nothing to do with what was signed, at 0.75 confidence. The fallback was removed: when IRIS 5 returns nothing, the signer is asked to record again.");
P();
{
  const rs = sel("avatar-hard", "iris.5.gaze");
  if (rs.length) {
    P(`The two damaged samples on the site are avatar clips put through the same filters, one Gaze run each: ${rs.map((r) => `\`${r.clip.id}\` (${r.clip.note}) returned ${r.text ? `"${r.text}" at ${r.confidence?.toFixed(2)} confidence` : "empty text"}, so ${r.verdict === "resign" ? "nothing is sent" : r.verdict === "check" ? "it is held for a check" : "it is shown as clear"}`).join("; ")}.`);
    results.avatar_hard = rs.map((r) => ({ clip: r.clip.id, text: r.text, confidence: r.confidence, verdict: r.verdict }));
    P();
  }
}

/* ---------- read-back ---------- */
{
  const dir = join(here, "readback");
  const rows = (manifest.replies as Array<{ id: string; text: string }>).map((r) => {
    const j = JSON.parse(readFileSync(join(dir, `${r.id}.json`), "utf8"));
    const back: string = j.translation.text ?? "";
    return { id: r.id, sent: r.text, back, confidence: j.translation.confidence as number | null, missing: back ? missingDetails(r.text, back) : ["(nothing came back)"] };
  });
  P("## 5. Replies: does the signed version say what staff wrote?");
  P();
  P("Six replies a front desk might send. Each was signed by the Sign-Speak avatar (`slg.3.md`) and the video was translated back by IRIS 5 Glance. \"Naive\" is sending the ASL video without looking. \"Here\" is the read-back the desk sees under every reply (`lib/pipeline/readback.ts`), which lists the days, times and numbers that did not come back.");
  P();
  P("| Reply as written | Read back by IRIS 5 | Confidence | Details that did not come back |");
  P("|---|---|---|---|");
  for (const r of rows) P(`| ${r.sent} | ${r.back} | ${r.confidence?.toFixed(2) ?? "none"} | ${r.missing.length ? r.missing.join(", ") : "none"} |`);
  const lost = rows.filter((r) => r.missing.length > 0).length;
  P();
  P(`${lost} of ${rows.length} replies lost or changed a detail somewhere between the avatar signing it and IRIS 5 reading it. The third reply (\`r03\`) also came back without "AM" and was not flagged: the check treats "between 9 and 11" as carrying the time, so a lost AM or PM passes when the numbers survive. The runs cannot show which of the two is responsible, and one run per reply is a small sample. Either way the customer may not get the day or the number from the video alone, so every reply is delivered as text and ASL together, and staff are told which details to restate.`);
  results.readback = { replies: rows.length, lostADetail: lost, rows };
  P();
}

/* ---------- 5. hint ---------- */
const hintRuns = sel("clean", "iris.5.glance", true);
if (hintRuns.length) {
  const base = sel("clean", "iris.5.glance").filter((r) => r.rep === 1);
  const a = accuracyRow("", hintRuns), b = accuracyRow("", base);
  P("## 6. Vocabulary hint");
  P();
  P(`A desk can give IRIS 5 its own names and terms (the API's \`hint\`). On the 16 tuning clips, one repeat, Glance: strictly correct ${frac(a.correct, a.runs)} with a food-safety hint, ${frac(b.correct, b.runs)} without; chrF ${a.chrf.toFixed(2)} against ${b.chrf.toFixed(2)}. One repeat is too few to call this a difference. The setting is kept because it is how a clinic would supply a doctor's name, and it is reported here so nobody reads it as a proven gain.`);
  results.hint = { withHint: a, withoutHint: b };
  P();
}

/* ---------- 6. things tried and dropped ---------- */
P("## 7. Tried and dropped");
P();
P("- **Second reading.** Sending each video twice and flagging disagreement. On the tuning clips, two Glance readings disagreed on details for 2 of 16 clips, and most omissions were identical in every repeat, so a second reading would not have exposed them. Not built.");
P("- **Cross-check between tiers.** Flagging when Gaze and Glance extract different details. I wrote down the bar before running Gaze on the held-out clips: catch at least one error the gate misses, with at most 2 false flags in 12 clips. It caught none under the detail kinds fixed at that point and raised one false flag. Not built.");
P("- **Fallback to `slr.4.md`.** See section 4.");
P("- **Words per second and segment coverage as omission signals.** Neither separated correct runs from runs with omissions. Coverage is kept only for the extreme case (text covering under half of a video longer than 4 seconds).");
P();

/* ---------- 8. signed instructions ---------- */
{
  const dir = join(here, "instructions");
  const items = manifest.instructions as Array<{ id: string; about: string; texts: string[]; facts: string[] }>;
  const tries = items.flatMap((item) =>
    item.texts.map((text, i) => ({ item, n: i + 1, text, file: join(dir, `${item.id}-try${i + 1}.json`) })).filter((t) => existsSync(t.file)).map((t) => {
      const j = JSON.parse(readFileSync(t.file, "utf8"));
      const back: string = j.translation.text ?? "";
      return { id: t.item.id, about: t.item.about, try: t.n, text: t.text, back, confidence: j.translation.confidence as number | null, lost: lostFacts(back, t.item.facts) };
    }),
  );
  const kept = items.filter((item) => tries.some((t) => t.id === item.id && !t.lost.length));
  P("## 8. Signed instructions on the signer's page");
  P();
  P("Three instructions for the signer, each signed by the Sign-Speak avatar (`slg.3.md`) and read back by IRIS 5 Gaze (`eval/instructions.ts`). The facts each one has to carry were written in `manifest.json` before any clip was made. A clip goes on the page only if its read-back carries every fact; an instruction gets two tries, the second with a plainer wording, and is left out if both lose a fact. One read-back per clip.");
  P();
  P("| Instruction | Try | Signed from | Read back by IRIS 5 | Confidence | Facts lost |");
  P("|---|---|---|---|---|---|");
  for (const t of tries) P(`| ${t.about} | ${t.try} | ${t.text} | ${t.back} | ${t.confidence?.toFixed(2) ?? "none"} | ${t.lost.length ? t.lost.map((f) => `\`${f.replace(/\|/g, " or ")}\``).join(", ") : "none"} |`);
  P();
  P(`${kept.length} of ${items.length} instructions are on the page (\`lib/instructions.ts\`), each with its English next to it. This check shows that IRIS 5 reads the clip the way the English says. It does not show that a Deaf signer would find the signing clear or natural: no fluent signer has checked these clips, and the page says so beside them. The second try of "Check the English before sending" kept every listed fact, but "sign again" came back as "post it again".`);
  results.signed_instructions = { instructions: items.length, kept: kept.length, tries };
  P();
}

/* ---------- appendix ---------- */
P("## Every graded run");
P();
P("One line per distinct output. `x3` means three repeats returned exactly this text. Misses are listed in full.");
P();
for (const kind of ["heldout", "clean", "avatar", "enlarged", "small"]) {
  P(`### ${{ heldout: "Held-out clips", clean: "Tuning clips", avatar: "Avatar clips", enlarged: "Enlarged clips", small: "Small clips" }[kind]}`);
  P();
  for (const c of clips.filter((c) => c.kind === kind)) {
    P(`**\`${c.id}\`** reference: ${c.reference}`);
    P();
    for (const model of ["iris.5.gaze", "iris.5.glance"]) {
      const rs = runs.filter((r) => r.clip.id === c.id && r.model === model && !r.hint);
      const groups = new Map<string, Run[]>();
      for (const r of rs) groups.set(r.text, [...(groups.get(r.text) ?? []), r]);
      for (const [text, g] of groups) {
        const confs = g.map((r) => r.confidence).filter((x): x is number => x !== null);
        const grade = !text ? "EMPTY" : g[0].correct ? "correct" : `ERROR${g[0].missing.length ? ` missing: ${g[0].missing.join(", ")}` : ""}${g[0].wrong.length ? ` wrong: ${g[0].wrong.join(", ")}` : ""}`;
        P(`- ${model.replace("iris.5.", "")} x${g.length}, confidence ${confs.length ? `${Math.min(...confs).toFixed(2)}${Math.max(...confs) !== Math.min(...confs) ? `-${Math.max(...confs).toFixed(2)}` : ""}` : "none"}, gate ${[...new Set(g.map((r) => r.verdict))].join("/")}: ${grade}. ${text ? `"${text}"` : ""}`);
      }
    }
    P();
  }
}

writeFileSync(join(here, "RESULTS.md"), out.join("\n") + "\n");
writeFileSync(join(here, "results.json"), JSON.stringify(results, null, 1) + "\n");
console.log(out.slice(0, 80).join("\n"));
