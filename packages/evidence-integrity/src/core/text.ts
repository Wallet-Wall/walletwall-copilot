/**
 * Text admission (TU-1 steps 2, 3 and 5) and the JSON reader binding (step 4).
 *
 * Step 2 refuses a leading EF BB BF (never stripped). Step 3 decodes UTF-8 fatally, with the BOM kept, so every
 * ill-formed sequence (overlong forms, encoded surrogates, values above U+10FFFF, truncation, stray continuation bytes,
 * CESU-8 pairs) is refused and no replacement character is ever substituted. Step 4 is the shared strict reader. Step 5
 * finds unpaired surrogates, which can only come from a JSON escape. Pure.
 */

import { parseStrictJson } from "../../../mcp/src/wallprint/strict-json.ts";

export type TextRefusal = "BOM_NOT_ALLOWED" | "INVALID_UTF8";
export type JsonRefusal = "JSON_SYNTAX" | "DUPLICATE_MEMBER" | "NESTING_TOO_DEEP" | "LONE_SURROGATE";

/** TU-1 steps 2 and 3. */
export function decodeText(bytes: Uint8Array): { ok: true; text: string } | { ok: false; code: TextRefusal } {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { ok: false, code: "BOM_NOT_ALLOWED" };
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return { ok: false, code: "INVALID_UTF8" };
  }
}

/** TU-1 steps 4 and 5 over decoded text. */
export function parseJsonText(text: string, maxDepth: number): { ok: true; value: unknown } | { ok: false; code: JsonRefusal } {
  const parsed = parseStrictJson(text, maxDepth);
  if (!parsed.ok) {
    const code = parsed.problem === "DUPLICATE_KEY" ? "DUPLICATE_MEMBER" : parsed.problem === "TOO_DEEP" ? "NESTING_TOO_DEEP" : "JSON_SYNTAX";
    return { ok: false, code };
  }
  if (containsLoneSurrogate(parsed.value)) return { ok: false, code: "LONE_SURROGATE" };
  return { ok: true, value: parsed.value };
}

export function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) {
        i++;
        continue;
      }
      return true;
    }
    if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

/** True when any member name or string value, at any depth, holds an unpaired surrogate (class C3a). */
export function containsLoneSurrogate(value: unknown): boolean {
  if (typeof value === "string") return hasLoneSurrogate(value);
  if (Array.isArray(value)) return value.some((v) => containsLoneSurrogate(v));
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) if (hasLoneSurrogate(k) || containsLoneSurrogate(v)) return true;
  }
  return false;
}

/** Printable ASCII only (U+0020 to U+007E): the TU-3 character set of every WWIP string. */
export function isPrintableAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

/** Number of Unicode scalar values (EP-3, EP-4 count characters this way; an unpaired surrogate counts as one). */
export function scalarLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}
