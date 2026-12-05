/**
 * L3, the Node identity binding (DL-3): the only layer that computes L1 identities and serializes WWIP objects.
 * Canonicalization is the shared `canonicalize` (JCS-WW, default mode); the preimage is the shared primitive
 * `domainSeparatedBytes` (packages/mcp/src/preimage.ts), called only with a registry tag and canonical text (TU-6); the digest is SHA-512 from
 * `node:crypto`. No canonicalizer or preimage construction of its own (DL-6). No file system, no network.
 */

import { createHash } from "node:crypto";
import { canonicalize } from "../../../mcp/src/canonical.ts";
import { domainSeparatedBytes } from "../../../mcp/src/preimage.ts";
import type { CanonicalObservation, DigestObservation, Effect, IdentityObservation, SealObservation } from "../core/observations.ts";
import { TAGS, type RegistryTag } from "../core/vocabulary.ts";

const encoder = new TextEncoder();

export function sha512Hex(bytes: Uint8Array): string {
  return createHash("sha512").update(bytes).digest("hex");
}

/** JCS-WW text of a WWIP object (throws when the object is not canonicalizable: an internal error). */
export function canonicalText(value: unknown): string {
  return canonicalize(value);
}

/** The L1 preimage `UTF-8(tag) || 0x00 || UTF-8(canonicalText)` (section 8), built by the shared primitive. */
export function preimage(tag: RegistryTag, text: string): Uint8Array {
  return domainSeparatedBytes(tag, text);
}

/** The L1 identity digest of a value under a registry tag. */
export function l1Digest(tag: RegistryTag, value: unknown): { canonical: string; digest: string } {
  const canonical = canonicalText(value);
  return { canonical, digest: sha512Hex(preimage(tag, canonical)) };
}

/** Results, receipts and conformance runs on the wire: JCS-WW text followed by one LF (section 15.6). */
export function serialize(value: unknown): string {
  return `${canonicalText(value)}\n`;
}

/** Perform one identity effect (layer "identity") of a run procedure. */
export function performIdentity(effect: Extract<Effect, { layer: "identity" }>): IdentityObservation | SealObservation | DigestObservation | CanonicalObservation {
  switch (effect.op) {
    case "IDENTITY": {
      const { canonical, digest } = l1Digest(effect.tag, effect.value);
      return { kind: "IDENTITY", canonical, digest };
    }
    case "SEAL_RECEIPT": {
      const { canonical, digest } = l1Digest(TAGS.receipt, effect.receipt);
      return { kind: "SEALED", bytes: encoder.encode(`${canonical}\n`), digest };
    }
    case "DIGEST": {
      const hash = createHash("sha512");
      for (let i = 0n; i < effect.repeat; i++) hash.update(effect.bytes);
      return { kind: "DIGEST", digest: hash.digest("hex") };
    }
    case "CANONICAL":
      try {
        return { kind: "CANONICAL", text: canonicalize(effect.value) };
      } catch {
        return { kind: "NOT_JCS" };
      }
  }
}
