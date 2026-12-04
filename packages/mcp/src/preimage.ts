/**
 * The domain-separated byte construction, and nothing else: `UTF-8(tag) || 0x00 || UTF-8(canonicalText)`.
 *
 * A leaf module with no imports. It builds bytes only: it does not canonicalize, validate, hash or sign anything, it selects no
 * algorithm and it establishes no authenticity. The caller passes text that is already canonical (WallPrint passes the engine's
 * RFC 8785 output) and a tag with no 0x00, so that the first 0x00 is the only boundary. Neither is checked here: these are
 * exactly the bytes WallPrint has always signed, and a check would change them. WallPrint's `domainSeparatedPreimage`
 * (wallprint/attestation.ts) is the compatibility wrapper over this function.
 *
 * Pure: no clock, no I/O, no randomness, no state between calls.
 */

const encoder = new TextEncoder();

export function domainSeparatedBytes(tag: string, canonicalText: string): Uint8Array {
  const prefix = encoder.encode(tag);
  const body = encoder.encode(canonicalText);
  const out = new Uint8Array(prefix.length + 1 + body.length);
  out.set(prefix, 0);
  out.set(body, prefix.length + 1);
  return out;
}
