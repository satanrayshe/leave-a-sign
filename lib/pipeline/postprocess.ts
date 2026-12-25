import type { Segment } from "../signspeak";

export interface Sentence {
  /** Ids of the Sign-Speak segments this sentence was built from. The first one is used for feedback. */
  ids: string[];
  start: number;
  end: number;
  text: string;
}

const ENDS_SENTENCE = /[.!?]["')\]]?$/;
/** "E." in "E. coli", "U.S.", "Dr." and friends end with a period without ending a sentence. */
const ABBREVIATION = /(?:^|\s)(?:[A-Za-z]\.|[A-Z]\.[A-Z]\.|Dr\.|Mr\.|Mrs\.|Ms\.|St\.|No\.|vs\.|etc\.)$/;

/**
 * IRIS 5 sometimes splits one sentence over several segments ("E." / "coli is short for ...").
 * A reader wants whole sentences, so segments are joined until one really ends.
 */
export function toSentences(segments: Segment[]): Sentence[] {
  const out: Sentence[] = [];
  let open: Sentence | null = null;
  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;
    if (open) {
      open.ids.push(seg.id);
      open.end = seg.end;
      open.text = `${open.text} ${text}`;
    } else {
      open = { ids: [seg.id], start: seg.start, end: seg.end, text };
    }
    const done = ENDS_SENTENCE.test(open.text) && !ABBREVIATION.test(open.text);
    if (done) {
      out.push(open);
      open = null;
    }
  }
  if (open) out.push(open);
  // A lone trailing fragment such as "coli." belongs to the sentence before it.
  for (let i = out.length - 1; i > 0; i--) {
    if (/^[a-z]/.test(out[i].text) && out[i].text.split(/\s+/).length <= 2) {
      out[i - 1] = { ids: [...out[i - 1].ids, ...out[i].ids], start: out[i - 1].start, end: out[i].end, text: `${out[i - 1].text.replace(/\.$/, "")} ${out[i].text}` };
      out.splice(i, 1);
    }
  }
  return out;
}

export function sentencesToText(sentences: Sentence[]): string {
  return sentences.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
}

/** True when the translation stops without finishing its last sentence. */
export function endsMidSentence(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return !ENDS_SENTENCE.test(t);
}
