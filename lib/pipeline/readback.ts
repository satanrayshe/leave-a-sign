import { findDetails } from "./triage";

/**
 * Read-back check for replies. The desk's English reply is signed by the avatar; IRIS 5
 * then translates that video back to English. If a day, time, amount or number from the
 * reply is not in the read-back, the signed version may not carry it, and staff are told.
 */
const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Lowercase words and digits, with number words up to 99 written as digits and "p.m." as "pm". */
export function tokens(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/\b([ap])\.m\b\.?/g, "$1m")
    .replace(/(\d)\s?([ap]m)\b/g, "$1 $2")
    .replace(/:00\b/g, "")
    .replace(/\bo'?clock\b|\bdollars?\b|\$/g, " ")
    .replace(/(\d)[-. ](?=\d)/g, "$1")
    .split(/[^a-z0-9@.]+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w in TENS) {
      const unit = UNITS.indexOf(words[i + 1] ?? "");
      if (unit > 0 && unit < 10) {
        out.push(String(TENS[w] + unit));
        i++;
      } else out.push(String(TENS[w]));
    } else if (UNITS.includes(w)) out.push(String(UNITS.indexOf(w)));
    else out.push(w);
  }
  return out;
}

const containsRun = (hay: string[], needle: string[]) => needle.length > 0 && hay.some((_, i) => needle.every((n, j) => hay[i + j] === n));

/** Details in the sent reply that the read-back does not contain, in order, without repeats. */
export function missingDetails(sent: string, readBack: string): string[] {
  const hay = tokens(readBack);
  const out: string[] = [];
  for (const d of findDetails(sent)) {
    const needle = tokens(d.text);
    // "between 9 and 11 AM" read back as "between 9 and 11" still carries the time.
    const relaxed = d.kind === "time" ? needle.filter((t) => t !== "am" && t !== "pm" && t !== "from" && t !== "to") : needle;
    const found = containsRun(hay, needle) || (d.kind === "time" && relaxed.every((t) => hay.includes(t)));
    if (!found && !out.includes(d.text)) out.push(d.text);
  }
  return out;
}
