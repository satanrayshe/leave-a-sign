/**
 * Reads the length of a video from its container header, without decoding it. Used on the
 * server before a paid call, so a long video cannot be pushed past the recording limit.
 * Returns null when the header does not say.
 */
export function videoSeconds(bytes: Buffer): number | null {
  // MP4 and MOV: the movie header box.
  const mvhd = bytes.indexOf("mvhd", 0, "latin1");
  if (mvhd >= 0 && mvhd + 36 <= bytes.length) {
    const version = bytes[mvhd + 4];
    const timescale = bytes.readUInt32BE(mvhd + (version === 1 ? 24 : 16));
    const duration = version === 1 ? Number(bytes.readBigUInt64BE(mvhd + 28)) : bytes.readUInt32BE(mvhd + 20);
    if (timescale > 0 && duration > 0 && duration !== 0xffffffff) return duration / timescale;
  }
  // WebM: Duration (0x4489) in the segment information, in units of TimecodeScale (0x2AD7B1).
  if (bytes.length > 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) {
    const head = bytes.subarray(0, Math.min(bytes.length, 1 << 20));
    let scale = 1_000_000;
    const s = head.indexOf(Buffer.from([0x2a, 0xd7, 0xb1]));
    if (s >= 0) {
      const n = head[s + 3] & 0x0f;
      if (n >= 1 && n <= 6 && s + 4 + n <= head.length) scale = head.readUIntBE(s + 4, n);
    }
    for (let i = head.indexOf(Buffer.from([0x44, 0x89])); i >= 0; i = head.indexOf(Buffer.from([0x44, 0x89]), i + 1)) {
      const size = head[i + 2];
      if (size === 0x88 && i + 11 <= head.length) return (head.readDoubleBE(i + 3) * scale) / 1e9;
      if (size === 0x84 && i + 7 <= head.length) return (head.readFloatBE(i + 3) * scale) / 1e9;
    }
  }
  return null;
}
