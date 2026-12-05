/**
 * The conformance vector file (section 15.3): classes V2 to V5 over the bytes read, and the evaluation of each vector
 * against this implementation. The pin is checked before any decoding, so a file that fails it is never parsed (V2).
 * Inputs are lowercase hexadecimal of exact bytes, so the file is ASCII-only. Evaluation yields identity requests as
 * data (DIGEST, CANONICAL, IDENTITY) and stops at an interruption, counting what did not complete as not run
 * (section 15.3: total = passed + failed + notRun). Pure.
 */

import { parseStrictJson } from "../../../mcp/src/wallprint/strict-json.ts";
import { fromHex, toHex, utf8 } from "./bytes.ts";
import { admitArgumentValue, admitSumsBytes, type ExpectationAdmission } from "./expectation.ts";
import { decU64, isHex512, isId } from "./grammar.ts";
import { admitManifestBytes } from "./manifest.ts";
import type { CanonicalObservation, DigestObservation, Effect, IdentityObservation, Observation } from "./observations.ts";
import { pathRef } from "./pathref.ts";
import { decodeText, parseJsonText } from "./text.ts";
import { PROFILE_VERSION, RUN_LIMITS, TAGS, TYPES, isFindingCode, isReason, type FindingCode } from "./vocabulary.ts";

export type VectorKind = "L0" | "JCS" | "MANIFEST" | "EXPECTATION_ARGUMENT" | "SUMS_FILE" | "PATHREF";
export interface Vector {
  readonly id: string;
  readonly kind: VectorKind;
  readonly input: Readonly<Record<string, string>>;
  readonly expected: Readonly<Record<string, string | null>>;
}
export interface VectorVerdict {
  readonly id: string;
  readonly verdict: "PASS" | "FAIL" | "NOT_RUN";
}
export type VectorFileEvaluation =
  | { readonly kind: "REFUSED"; readonly code: FindingCode }
  | { readonly kind: "EVALUATED"; readonly verdicts: readonly VectorVerdict[]; readonly interrupted: boolean };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const keysAre = (o: Obj, keys: readonly string[]): boolean => {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.hasOwn(o, x));
};
const isHexBytes = (v: unknown): v is string => typeof v === "string" && fromHex(v) !== null;
const isText = (v: unknown): boolean => isHexBytes(v) && decodeText(fromHex(v)!).ok;
const strOrNull = (v: unknown): boolean => v === null || typeof v === "string";

const INPUT_KEYS: Readonly<Record<VectorKind, readonly string[]>> = {
  L0: ["hex", "repeat"], JCS: ["hex"], MANIFEST: ["hex"], EXPECTATION_ARGUMENT: ["hex"], SUMS_FILE: ["hex", "argument", "platform"], PATHREF: ["hex"],
};

function validExpected(kind: VectorKind, e: Obj): boolean {
  const refusal = (keys: readonly string[]): boolean =>
    keysAre(e, keys) && e["admission"] === "REFUSED" && typeof e["class"] === "string" && typeof e["code"] === "string" && isFindingCode(e["code"]) &&
    (e["reason"] === null || (typeof e["reason"] === "string" && isReason(e["reason"]))) && (!keys.includes("pointer") || strOrNull(e["pointer"]));
  switch (kind) {
    case "L0":
      return keysAre(e, ["digest"]) && typeof e["digest"] === "string" && isHex512(e["digest"]);
    case "JCS":
      return (keysAre(e, ["canonical"]) && isHexBytes(e["canonical"])) || (keysAre(e, ["refused"]) && (e["refused"] === "NOT_JSON" || e["refused"] === "NOT_JCS"));
    case "MANIFEST":
      return (keysAre(e, ["admission", "canonical", "identity"]) && e["admission"] === "ADMITTED" && isHexBytes(e["canonical"]) && typeof e["identity"] === "string" && isHex512(e["identity"]))
        || refusal(["admission", "class", "code", "reason", "pointer"]);
    case "EXPECTATION_ARGUMENT":
      return (keysAre(e, ["admission"]) && e["admission"] === "ADMITTED") || refusal(["admission", "class", "code", "reason"]);
    case "SUMS_FILE":
      return (keysAre(e, ["admission", "digest"]) && e["admission"] === "ADMITTED" && typeof e["digest"] === "string" && isHex512(e["digest"])) || refusal(["admission", "class", "code", "reason"]);
    case "PATHREF":
      return keysAre(e, ["pathRef"]) && typeof e["pathRef"] === "string";
  }
}

/** V5: the closed schema of the vector file. */
export function parseVectorFile(value: unknown): Vector[] | null {
  if (!isObj(value) || !keysAre(value, ["type", "vectorsVersion", "profileVersion", "vectors"])) return null;
  if (value["type"] !== TYPES.vectors || value["vectorsVersion"] !== PROFILE_VERSION || value["profileVersion"] !== PROFILE_VERSION) return null;
  const list = value["vectors"];
  if (!Array.isArray(list) || list.length === 0) return null;
  const ids = new Set<string>();
  const out: Vector[] = [];
  for (const v of list) {
    if (!isObj(v) || !keysAre(v, ["id", "kind", "input", "expected"])) return null;
    const { id, kind, input, expected } = v;
    if (typeof id !== "string" || !isId(id) || ids.has(id)) return null;
    ids.add(id);
    if (typeof kind !== "string" || !Object.hasOwn(INPUT_KEYS, kind)) return null;
    const k = kind as VectorKind;
    if (!isObj(input) || !keysAre(input, INPUT_KEYS[k]) || !isHexBytes(input["hex"])) return null;
    if (k === "L0") {
      const r = typeof input["repeat"] === "string" ? decU64(input["repeat"]) : null;
      if (r === null || !r.ok || r.value < 1n) return null;
    }
    if (k === "EXPECTATION_ARGUMENT" && !isText(input["hex"])) return null;
    if (k === "SUMS_FILE" && (!isText(input["argument"]) || (input["platform"] !== "POSIX" && input["platform"] !== "WINDOWS"))) return null;
    if (!isObj(expected) || !validExpected(k, expected)) return null;
    out.push({ id, kind: k, input: input as Record<string, string>, expected: expected as Record<string, string | null> });
  }
  return out;
}

function* ask<T extends Observation>(effect: Effect): Generator<Effect, T, Observation> {
  const observation: Observation = yield effect;
  return observation as T;
}
const fx = { stage: "EVALUATION", interruptible: true } as const;
const same = (a: Readonly<Record<string, string | null>>, b: Readonly<Record<string, string | null>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
const expectationActual = (r: ExpectationAdmission, withDigest: boolean): Record<string, string | null> =>
  r.ok ? (withDigest ? { admission: "ADMITTED", digest: r.digest } : { admission: "ADMITTED" }) : { admission: "REFUSED", class: r.error.class, code: r.error.code, reason: r.error.reason };

/** The actual output of this implementation for one vector, or INTERRUPTED. */
export function* actualFor(v: Vector): Generator<Effect, Record<string, string | null> | "INTERRUPTED", Observation> {
  const bytes = fromHex(v.input["hex"]!)!;
  const text = (hex: string): string => (decodeText(fromHex(hex)!) as { text: string }).text;
  switch (v.kind) {
    case "L0": {
      const d = yield* ask<DigestObservation>({ op: "DIGEST", layer: "identity", bytes, repeat: BigInt(v.input["repeat"]!), ...fx });
      return d.kind === "INTERRUPTED" ? "INTERRUPTED" : { digest: d.digest };
    }
    case "JCS": {
      const decoded = decodeText(bytes);
      const parsed = decoded.ok ? parseStrictJson(decoded.text, Number(RUN_LIMITS.vectorNestingDepth)) : null;
      if (parsed === null || !parsed.ok) return { refused: "NOT_JSON" };
      const c = yield* ask<CanonicalObservation>({ op: "CANONICAL", layer: "identity", value: parsed.value, ...fx });
      if (c.kind === "INTERRUPTED") return "INTERRUPTED";
      return c.kind === "NOT_JCS" ? { refused: "NOT_JCS" } : { canonical: toHex(utf8(c.text)) };
    }
    case "MANIFEST": {
      const a = admitManifestBytes(bytes);
      if (!a.ok) return { admission: "REFUSED", class: a.error.class, code: a.error.code, reason: a.error.reason, pointer: a.error.pointer };
      const id = yield* ask<IdentityObservation>({ op: "IDENTITY", layer: "identity", tag: TAGS.manifest, value: a.manifest.value, ...fx });
      return id.kind === "INTERRUPTED" ? "INTERRUPTED" : { admission: "ADMITTED", canonical: toHex(utf8(id.canonical)), identity: id.digest };
    }
    case "EXPECTATION_ARGUMENT":
      return expectationActual(admitArgumentValue(text(v.input["hex"]!)), false);
    case "SUMS_FILE":
      return expectationActual(admitSumsBytes(bytes, text(v.input["argument"]!), v.input["platform"] === "WINDOWS" ? "WINDOWS" : "POSIX"), true);
    case "PATHREF":
      return { pathRef: pathRef(bytes) };
  }
}

/** V2 to V5, then every vector in file order. */
export function* evaluateVectorFile(bytes: Uint8Array, sha512: string, pin: string): Generator<Effect, VectorFileEvaluation, Observation> {
  if (sha512 !== pin) return { kind: "REFUSED", code: "VECTOR_FILE_PIN_MISMATCH" };
  const decoded = decodeText(bytes);
  if (!decoded.ok) return { kind: "REFUSED", code: decoded.code };
  const parsed = parseJsonText(decoded.text, Number(RUN_LIMITS.vectorNestingDepth));
  if (!parsed.ok) return { kind: "REFUSED", code: parsed.code };
  const vectors = parseVectorFile(parsed.value);
  if (vectors === null) return { kind: "REFUSED", code: "VECTOR_FILE_MALFORMED" };
  const verdicts: VectorVerdict[] = [];
  for (let i = 0; i < vectors.length; i++) {
    const v = vectors[i]!;
    const actual = yield* actualFor(v);
    if (actual === "INTERRUPTED") {
      for (const rest of vectors.slice(i)) verdicts.push({ id: rest.id, verdict: "NOT_RUN" });
      return { kind: "EVALUATED", verdicts, interrupted: true };
    }
    verdicts.push({ id: v.id, verdict: same(actual, v.expected) ? "PASS" : "FAIL" });
  }
  return { kind: "EVALUATED", verdicts, interrupted: false };
}
