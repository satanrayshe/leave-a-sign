/**
 * Reads the length of a video from its container, without decoding it. Used on the server
 * before a paid call, so a long video cannot be pushed past the recording limit.
 *
 * Browser recordings often leave the header duration empty (Chrome and Firefox WebM,
 * Safari fragmented MP4), so the timestamps of the last cluster or fragment are read too.
 * Returns null when the file gives no length at all; the caller refuses those.
 * This trusts what the file says about itself: it stops honest mistakes and casual abuse,
 * and the daily credit cap is what bounds a forged file.
 */
export function videoSeconds(bytes: Buffer): number | null {
  if (bytes.length > 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) return webmSeconds(bytes);
  return mp4Seconds(bytes);
}

/* ---------- MP4 and MOV ---------- */

type Box = { type: string; start: number; end: number };

function boxes(b: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = b.readUInt32BE(at);
    let head = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(b.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) size = to - at;
    if (size < head || at + size > to) break;
    out.push({ type: b.toString("latin1", at + 4, at + 8), start: at + head, end: at + size });
    at += size;
  }
  return out;
}

const child = (b: Buffer, parent: Box, type: string) => boxes(b, parent.start, parent.end).find((x) => x.type === type);
/** A 32-bit or 64-bit field after the version and flags, by box version. */
const field = (b: Buffer, at: number, wide: boolean) => (wide ? Number(b.readBigUInt64BE(at)) : b.readUInt32BE(at));

function mp4Seconds(b: Buffer): number | null {
  const top = boxes(b, 0, b.length);
  const moov = top.find((x) => x.type === "moov");
  if (!moov) return null;
  try {
    const mvhd = child(b, moov, "mvhd");
    let movieScale = 0;
    if (mvhd) {
      const v1 = b[mvhd.start] === 1;
      movieScale = b.readUInt32BE(mvhd.start + (v1 ? 20 : 12));
      const duration = field(b, mvhd.start + (v1 ? 24 : 16), v1);
      if (movieScale > 0 && duration > 0 && duration !== 0xffffffff) return duration / movieScale;
    }
    // Fragmented file: the header is empty and the length lives in the fragments.
    const mvex = child(b, moov, "mvex");
    const mehd = mvex && child(b, mvex, "mehd");
    if (mehd && movieScale > 0) {
      const duration = field(b, mehd.start + 4, b[mehd.start] === 1);
      if (duration > 0) return duration / movieScale;
    }
    const scales = new Map<number, number>();
    for (const trak of boxes(b, moov.start, moov.end).filter((x) => x.type === "trak")) {
      const tkhd = child(b, trak, "tkhd");
      const mdia = child(b, trak, "mdia");
      const mdhd = mdia && child(b, mdia, "mdhd");
      if (!tkhd || !mdhd) continue;
      const id = b.readUInt32BE(tkhd.start + (b[tkhd.start] === 1 ? 20 : 12));
      scales.set(id, b.readUInt32BE(mdhd.start + (b[mdhd.start] === 1 ? 20 : 12)));
    }
    let last: number | null = null;
    for (const moof of top.filter((x) => x.type === "moof")) {
      for (const traf of boxes(b, moof.start, moof.end).filter((x) => x.type === "traf")) {
        const tfhd = child(b, traf, "tfhd");
        const tfdt = child(b, traf, "tfdt");
        const scale = tfhd ? scales.get(b.readUInt32BE(tfhd.start + 4)) : 0;
        if (!tfdt || !scale) continue;
        // Start time of this fragment: the file is at least this long.
        last = Math.max(last ?? 0, field(b, tfdt.start + 4, b[tfdt.start] === 1) / scale);
      }
    }
    return last;
  } catch {
    return null;
  }
}

/* ---------- WebM ---------- */

const CLUSTER = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

/** An EBML variable-length number: its width is given by the leading zero bits of the first byte. */
function vint(b: Buffer, at: number): { value: number; next: number } | null {
  if (at >= b.length || b[at] === 0) return null;
  const width = Math.clz32(b[at]) - 23;
  if (at + width > b.length) return null;
  let value = b[at] & (0xff >> width);
  for (let i = 1; i < width; i++) value = value * 256 + b[at + i];
  return { value, next: at + width };
}

function webmSeconds(b: Buffer): number | null {
  const firstCluster = b.indexOf(CLUSTER);
  // The segment information sits before the first cluster. Looking no further keeps video data from being misread.
  const head = b.subarray(0, Math.min(firstCluster >= 0 ? firstCluster : b.length, 1 << 20));
  // TimecodeScale (0x2AD7B1): nanoseconds per tick, one millisecond unless stated.
  let scale = 1_000_000;
  const s = head.indexOf(Buffer.from([0x2a, 0xd7, 0xb1]));
  if (s >= 0) {
    const n = head[s + 3] & 0x0f;
    if (n >= 1 && n <= 6 && s + 4 + n <= head.length) scale = head.readUIntBE(s + 4, n);
  }
  const seconds = (ticks: number) => (Number.isFinite(ticks) && ticks > 0 && ticks * scale < 1e15 ? (ticks * scale) / 1e9 : null);
  // Duration (0x4489) in the segment information.
  for (let i = head.indexOf(Buffer.from([0x44, 0x89])); i >= 0; i = head.indexOf(Buffer.from([0x44, 0x89]), i + 1)) {
    const size = head[i + 2];
    const found = size === 0x88 && i + 11 <= head.length ? seconds(head.readDoubleBE(i + 3)) : size === 0x84 && i + 7 <= head.length ? seconds(head.readFloatBE(i + 3)) : null;
    if (found !== null) return found;
  }
  // No duration written (a live recording): take the time of the last frame in the last cluster.
  for (let i = b.lastIndexOf(CLUSTER); i >= 0; i = i > 0 ? b.lastIndexOf(CLUSTER, i - 1) : -1) {
    const size = vint(b, i + 4);
    if (!size || b[size.next] !== 0xe7) continue;
    const n = b[size.next + 1] & 0x7f;
    if (n < 1 || n > 6 || size.next + 2 + n > b.length) continue;
    const start = b.readUIntBE(size.next + 2, n);
    let last = 0;
    let at = size.next + 2 + n;
    // SimpleBlock (0xA3) and BlockGroup (0xA0) follow; each block carries its offset from the cluster start.
    while (at < b.length && (b[at] === 0xa3 || b[at] === 0xa0)) {
      const len = vint(b, at + 1);
      if (!len) break;
      // In a BlockGroup the Block (0xA1) is the first child.
      const inner = b[at] === 0xa0 && b[len.next] === 0xa1 ? vint(b, len.next + 1) : null;
      const track = b[at] === 0xa3 ? vint(b, len.next) : inner ? vint(b, inner.next) : null;
      if (track && track.next + 2 <= b.length) last = Math.max(last, b.readInt16BE(track.next));
      at = len.next + len.value;
    }
    return seconds(start + last) ?? (start + last === 0 ? 0 : null);
  }
  return null;
}
