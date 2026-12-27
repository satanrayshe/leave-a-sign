/** Median of a list of numbers: the middle value, or the mean of the two middle values. */
export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The facts (regular expressions, matched without regard to case) that a text does not carry. */
export function lostFacts(text: string, facts: string[]): string[] {
  return facts.filter((f) => !new RegExp(f, "i").test(text));
}
