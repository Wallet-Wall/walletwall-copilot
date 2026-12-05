/**
 * Primitive grammars (section 3.3) and the RelPath grammar with its refusal reasons (sections 6.1 and 9.2 A-ORDER-5).
 * Values are refused, never normalized: upper-case hex, a 0x prefix, whitespace, a sign or a leading zero is refused.
 * Pure.
 */

import { DEC_U64_MAX, LIMITS, type PathReason } from "./vocabulary.ts";

const HEX512 = /^[0-9a-f]{128}$/;
const HEX256 = /^[0-9a-f]{64}$/;
const DEC = /^(?:0|[1-9][0-9]{0,19})$/;
const ID = /^[a-z0-9][a-z0-9._-]{2,127}$/;
const VERSION_TEXT = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
const SEGMENT_CHAR = /^[A-Za-z0-9._-]$/;
const RESERVED_STEMS = new Set(["CON", "PRN", "AUX", "NUL", ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((d) => [`COM${d}`, `LPT${d}`])]);

export const isHex512 = (s: string): boolean => HEX512.test(s);
export const isHex256 = (s: string): boolean => HEX256.test(s);
export const isId = (s: string): boolean => ID.test(s);
export const isVersionText = (s: string): boolean => VERSION_TEXT.test(s);

/** DecU64: the grammar, then the range. */
export function decU64(s: string): { ok: true; value: bigint } | { ok: false; code: "INVALID_DECIMAL" | "DECIMAL_OUT_OF_RANGE" } {
  if (!DEC.test(s)) return { ok: false, code: "INVALID_DECIMAL" };
  const value = BigInt(s);
  if (value > DEC_U64_MAX) return { ok: false, code: "DECIMAL_OUT_OF_RANGE" };
  return { ok: true, value };
}

/**
 * The first applicable RelPath refusal reason, evaluated over the whole path in the order of A-ORDER-5, or null when the
 * path is a RelPath. Length limits count bytes; every admitted character is ASCII, so bytes equal characters, and a
 * non-ASCII character is refused as CHARACTER before any length is compared.
 */
export function relPathReason(path: string): PathReason | null {
  const segments = path.split("/");
  if (segments.some((s) => s.length === 0)) return "EMPTY_SEGMENT";
  if (segments.some((s) => s === "." || s === "..")) return "DOT_SEGMENT";
  if (segments.some((s) => s.endsWith("."))) return "TRAILING_DOT";
  if (segments.some((s) => s.startsWith("-"))) return "LEADING_HYPHEN";
  if (segments.some((s) => [...s].some((c) => !SEGMENT_CHAR.test(c)))) return "CHARACTER";
  if (segments.some((s) => BigInt(s.length) > LIMITS.segmentBytes)) return "SEGMENT_TOO_LONG";
  if (BigInt(segments.length) > LIMITS.pathSegments) return "TOO_MANY_SEGMENTS";
  if (BigInt(path.length) > LIMITS.pathBytes) return "PATH_TOO_LONG";
  if (segments.some((s) => RESERVED_STEMS.has((s.split(".")[0] as string).toUpperCase()))) return "RESERVED_NAME";
  return null;
}

export const isRelPath = (s: string): boolean => relPathReason(s) === null;

/** Whether one segment (as bytes) belongs to name class (a) of NP-2: a RelPath Segment. */
export function isSegmentBytes(name: Uint8Array): boolean {
  if (name.length === 0 || BigInt(name.length) > LIMITS.segmentBytes) return false;
  let text = "";
  for (const b of name) {
    if (b > 0x7e) return false;
    text += String.fromCharCode(b);
  }
  return relPathReason(text) === null;
}

/** ASCII case folding (A to Z only), for the C9 case-fold check. */
export function asciiFold(s: string): string {
  return s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}
