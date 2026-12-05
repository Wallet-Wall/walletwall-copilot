/**
 * Byte helpers for the pure core: lowercase hexadecimal, byte-wise comparison and exact UTF-8 encoding.
 * Pure: works on Uint8Array only (no Buffer), no I/O, no clock, no randomness.
 */

const encoder = new TextEncoder();
const HEX = "0123456789abcdef";

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += HEX[b >> 4]! + HEX[b & 15]!;
  return out;
}

/** Lowercase, even-length hexadecimal to bytes, or null when the text is not exactly that. */
export function fromHex(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** Byte-wise comparison: negative, zero or positive, like a sort comparator. */
export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a[i]! - b[i]!;
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return compareBytes(a, b) === 0;
}

/** Compare two ASCII strings by their bytes (for ASCII text this equals code-unit order). */
export function compareAscii(a: string, b: string): number {
  return compareBytes(utf8(a), utf8(b));
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const p of parts) length += p.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Split relative path bytes at the byte 0x2F. */
export function splitSegments(rel: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i <= rel.length; i++) {
    if (i === rel.length || rel[i] === 0x2f) {
      out.push(rel.subarray(start, i));
      start = i + 1;
    }
  }
  return out;
}

export function joinSegments(segments: readonly Uint8Array[]): Uint8Array {
  const parts: Uint8Array[] = [];
  segments.forEach((s, i) => {
    if (i > 0) parts.push(SLASH);
    parts.push(s);
  });
  return concatBytes(parts);
}

const SLASH = new Uint8Array([0x2f]);
