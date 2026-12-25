import { createHash, randomBytes } from "node:crypto";

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Random id that is easy to read out and hard to guess (about 5 bits a character). */
export function randomId(length: number): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

export function hashIp(ip: string): string {
  return createHash("sha256").update(`${process.env.IP_SALT ?? "leave-a-sign"}:${ip}`).digest("hex").slice(0, 10);
}

export const isId = (v: unknown, min = 6, max = 40): v is string => typeof v === "string" && v.length >= min && v.length <= max && /^[a-z0-9-]+$/.test(v);
