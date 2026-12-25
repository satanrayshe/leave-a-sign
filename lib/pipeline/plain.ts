/**
 * English is a second language for many Deaf ASL users, and the signing avatar is
 * clearest on short, literal sentences. This checks a staff reply before it is sent.
 */
export interface PlainIssue {
  kind: "long_sentence" | "idiom" | "abbreviation" | "too_long";
  text: string;
  advice: string;
}

const IDIOMS: Array<[RegExp, string]> = [
  [/\btouch base\b/i, "contact"],
  [/\breach out\b/i, "contact"],
  [/\bget back to you\b/i, "reply to you"],
  [/\bheads[- ]up\b/i, "notice"],
  [/\bin the loop\b/i, "informed"],
  [/\bballpark\b/i, "about"],
  [/\bat your earliest convenience\b/i, "when you can"],
  [/\bbear with us\b/i, "please wait"],
  [/\bplay it by ear\b/i, "decide later"],
  [/\bup in the air\b/i, "not decided"],
  [/\bon the same page\b/i, "agree"],
  [/\bsqueeze you in\b/i, "find a time for you"],
  [/\bno[- ]show\b/i, "missed appointment"],
  [/\bfollow up\b/i, "contact you again"],
  [/\bprior to\b/i, "before"],
  [/\bin order to\b/i, "to"],
  [/\bapologi[sz]e for any inconvenience\b/i, "sorry"],
];

const ABBREVIATIONS = /\b(?:ASAP|FYI|EOD|ETA|TBD|TBA|N\/A|appt|w\/|w\/o|e\.g\.|i\.e\.)(?=\s|$|[.,;])/gi;

export const MAX_SENTENCE_WORDS = 18;
export const MAX_REPLY_CHARS = 600;

export function checkPlainLanguage(reply: string): PlainIssue[] {
  const issues: PlainIssue[] = [];
  const text = reply.trim();
  if (!text) return issues;
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const words = sentence.split(/\s+/).filter(Boolean).length;
    if (words > MAX_SENTENCE_WORDS) {
      issues.push({ kind: "long_sentence", text: sentence.length > 60 ? `${sentence.slice(0, 57)}...` : sentence, advice: `${words} words. Split it into two sentences.` });
    }
  }
  for (const [re, plain] of IDIOMS) {
    const m = text.match(re);
    if (m) issues.push({ kind: "idiom", text: m[0], advice: `Say "${plain}" instead.` });
  }
  for (const m of text.matchAll(ABBREVIATIONS)) {
    issues.push({ kind: "abbreviation", text: m[0], advice: "Write it out in full." });
  }
  if (text.length > MAX_REPLY_CHARS) {
    issues.push({ kind: "too_long", text: `${text.length} characters`, advice: `Keep replies under ${MAX_REPLY_CHARS} characters, or send two.` });
  }
  return issues;
}
