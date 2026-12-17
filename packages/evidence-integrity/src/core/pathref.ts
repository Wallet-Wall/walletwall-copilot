/**
 * PathRef (NP-3): how a result names a scope entry. A relative path whose every segment is a RelPath Segment and which
 * meets the RelPath limits is reported as itself; anything else (non-ASCII, unrepresentable, too deep, too long, a
 * reserved or misleading name, the empty path of the root) as "~hex:" plus the lowercase hexadecimal of its bytes. "~"
 * is outside the RelPath alphabet, so the two forms never coincide, and both are ASCII. Pure.
 */

import { splitSegments, toHex } from "./bytes.ts";
import { isSegmentBytes, relPathReason } from "./grammar.ts";

export const PATHREF_PREFIX = "~hex:";

export function pathRef(rel: Uint8Array): string {
  if (rel.length > 0 && splitSegments(rel).every((s) => isSegmentBytes(s))) {
    let text = "";
    for (const b of rel) text += String.fromCharCode(b);
    if (relPathReason(text) === null) return text;
  }
  return PATHREF_PREFIX + toHex(rel);
}
