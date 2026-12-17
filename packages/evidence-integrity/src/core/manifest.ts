/**
 * Manifest 0.1 admission over the bytes acquisition read (section 9.2, steps 10 to 19: classes C2 to C9).
 *
 * Exactly one error is reported: the first failing check of the sequence; inside classes C4 to C9 the codes are tried in
 * order and, for each code, the class's scope is traversed in schema order (A-ORDER-1, A-ORDER-2). No error repeats an
 * input value (A-PTR-5): errors carry a class, a code, a reason from the closed list and a pointer built from schema
 * member names and indices only. Pure.
 */

import { asciiFold, decU64, isHex256, isHex512, isId, relPathReason } from "./grammar.ts";
import { decodeText, parseJsonText } from "./text.ts";
import { LIMITS, MANIFEST_KINDS, PROFILE_VERSION, TYPES, type FindingCode, type ManifestClass, type PathReason } from "./vocabulary.ts";

export interface FileEntry {
  readonly path: string;
  readonly bytes: bigint;
  readonly sha512: string;
  readonly sha256: string | null;
}

export interface AdmittedManifest {
  /** The parsed value, canonicalized by the identity binding (section 8). */
  readonly value: unknown;
  readonly kind: string;
  readonly id: string;
  readonly files: readonly FileEntry[];
  readonly selfPath: string | null;
  readonly sidecarPaths: readonly string[];
  readonly declaresSidecars: boolean;
}

export interface AdmissionError {
  readonly class: ManifestClass;
  readonly code: FindingCode;
  readonly reason: PathReason | null;
  readonly pointer: string | null;
}

export type Admission = { ok: true; manifest: AdmittedManifest } | { ok: false; error: AdmissionError };

type Obj = Record<string, unknown>;
const ROOT_MEMBERS = ["type", "manifestVersion", "subject", "files", "selfPath", "sidecarPaths"] as const;
const SUBJECT_MEMBERS = ["kind", "id"] as const;
const ENTRY_MEMBERS = ["path", "bytes", "sha512", "sha256"] as const;
const ENTRY_REQUIRED = ["path", "bytes", "sha512"] as const;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (o: Obj, k: string): boolean => Object.hasOwn(o, k);
const fail = (cls: ManifestClass, code: FindingCode, pointer: string | null, reason: PathReason | null = null): Admission => ({ ok: false, error: { class: cls, code, reason, pointer } });

/** Admit manifest text bytes (the size limit, C1, was enforced at acquisition). */
export function admitManifestBytes(bytes: Uint8Array): Admission {
  // C2: encoding.
  const decoded = decodeText(bytes);
  if (!decoded.ok) return fail("C2", decoded.code, null);
  // C3 and C3a: the strict reader with nesting bound 3, then unpaired surrogates.
  const parsed = parseJsonText(decoded.text, Number(LIMITS.nestingDepth));
  if (!parsed.ok) return fail(parsed.code === "LONE_SURROGATE" ? "C3a" : "C3", parsed.code, null);
  return admitManifestValue(parsed.value);
}

/** Classes C4 to C9 over a parsed value. */
export function admitManifestValue(value: unknown): Admission {
  // C4: selector.
  if (!isObject(value)) return fail("C4", "NOT_AN_OBJECT", "");
  if (value["type"] !== TYPES.manifest) return fail("C4", "WRONG_TYPE", "/type");
  if (value["manifestVersion"] !== PROFILE_VERSION) return fail("C4", "UNSUPPORTED_VERSION", "/manifestVersion");

  // C5: root shape, code-major.
  if (Object.keys(value).some((k) => !(ROOT_MEMBERS as readonly string[]).includes(k))) return fail("C5", "UNKNOWN_MEMBER", "");
  for (const m of ["subject", "files"] as const) if (!has(value, m)) return fail("C5", "MISSING_MEMBER", `/${m}`);
  for (const m of ["subject", "files", "selfPath", "sidecarPaths"] as const) if (has(value, m) && typeof value[m] === "number") return fail("C5", "NUMBER_NOT_ALLOWED", `/${m}`);
  const rootTypeOk: Record<string, (v: unknown) => boolean> = {
    subject: isObject,
    files: Array.isArray,
    selfPath: (v) => typeof v === "string",
    sidecarPaths: Array.isArray,
  };
  for (const m of ["subject", "files", "selfPath", "sidecarPaths"] as const) if (has(value, m) && !rootTypeOk[m]!(value[m])) return fail("C5", "WRONG_JSON_TYPE", `/${m}`);

  const subject = value["subject"] as Obj;
  const files = value["files"] as unknown[];
  const declaresSidecars = has(value, "sidecarPaths");
  const sidecars = declaresSidecars ? (value["sidecarPaths"] as unknown[]) : [];
  const selfPath = has(value, "selfPath") ? (value["selfPath"] as string) : null;

  // C6: counts.
  if (files.length === 0) return fail("C6", "FILES_EMPTY", "/files");
  if (BigInt(files.length) > LIMITS.filesMax) return fail("C6", "TOO_MANY_FILES", "/files");
  if (declaresSidecars && sidecars.length === 0) return fail("C6", "SIDECARS_EMPTY", "/sidecarPaths");
  if (BigInt(sidecars.length) > LIMITS.sidecarsMax) return fail("C6", "TOO_MANY_SIDECARS", "/sidecarPaths");

  // C7: nested shape, code-major over subject, files (each element, then its members) and sidecarPaths.
  if (Object.keys(subject).some((k) => !(SUBJECT_MEMBERS as readonly string[]).includes(k))) return fail("C7", "UNKNOWN_MEMBER", "/subject");
  for (let i = 0; i < files.length; i++) {
    const e = files[i];
    if (isObject(e) && Object.keys(e).some((k) => !(ENTRY_MEMBERS as readonly string[]).includes(k))) return fail("C7", "UNKNOWN_MEMBER", `/files/${i}`);
  }
  for (const m of SUBJECT_MEMBERS) if (!has(subject, m)) return fail("C7", "MISSING_MEMBER", `/subject/${m}`);
  for (let i = 0; i < files.length; i++) {
    const e = files[i];
    if (isObject(e)) for (const m of ENTRY_REQUIRED) if (!has(e, m)) return fail("C7", "MISSING_MEMBER", `/files/${i}/${m}`);
  }
  const nested = (code: "NUMBER_NOT_ALLOWED" | "WRONG_JSON_TYPE", bad: (v: unknown) => boolean, element: (v: unknown) => boolean): Admission | null => {
    for (const m of SUBJECT_MEMBERS) if (has(subject, m) && bad(subject[m])) return fail("C7", code, `/subject/${m}`);
    for (let i = 0; i < files.length; i++) {
      const e = files[i];
      if (element(e)) return fail("C7", code, `/files/${i}`);
      if (isObject(e)) for (const m of ENTRY_MEMBERS) if (has(e, m) && bad(e[m])) return fail("C7", code, `/files/${i}/${m}`);
    }
    for (let j = 0; j < sidecars.length; j++) if (bad(sidecars[j])) return fail("C7", code, `/sidecarPaths/${j}`);
    return null;
  };
  const isNumber = (v: unknown): boolean => typeof v === "number";
  const notString = (v: unknown): boolean => typeof v !== "string";
  const numberFailure = nested("NUMBER_NOT_ALLOWED", isNumber, isNumber);
  if (numberFailure) return numberFailure;
  const typeFailure = nested("WRONG_JSON_TYPE", notString, (v) => !isObject(v));
  if (typeFailure) return typeFailure;

  const entries = files as Obj[];
  const kind = subject["kind"] as string;
  const id = subject["id"] as string;
  const sidecarPaths = sidecars as string[];

  // C8: values, code-major.
  if (!(MANIFEST_KINDS as readonly string[]).includes(kind)) return fail("C8", "INVALID_KIND", "/subject/kind");
  if (!isId(id)) return fail("C8", "INVALID_ID", "/subject/id");
  const pathMembers: [string, string][] = [
    ...entries.map((e, i): [string, string] => [e["path"] as string, `/files/${i}/path`]),
    ...(selfPath === null ? [] : [[selfPath, "/selfPath"] as [string, string]]),
    ...sidecarPaths.map((p, j): [string, string] => [p, `/sidecarPaths/${j}`]),
  ];
  for (const [p, pointer] of pathMembers) {
    const reason = relPathReason(p);
    if (reason !== null) return fail("C8", "INVALID_PATH", pointer, reason);
  }
  const decimals = entries.map((e) => decU64(e["bytes"] as string));
  for (const code of ["INVALID_DECIMAL", "DECIMAL_OUT_OF_RANGE"] as const) {
    for (let i = 0; i < decimals.length; i++) {
      const d = decimals[i]!;
      if (!d.ok && d.code === code) return fail("C8", code, `/files/${i}/bytes`);
    }
  }
  const sizes = decimals.map((d) => (d.ok ? d.value : 0n));
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (!isHex512(e["sha512"] as string)) return fail("C8", "INVALID_HEX", `/files/${i}/sha512`);
    if (has(e, "sha256") && !isHex256(e["sha256"] as string)) return fail("C8", "INVALID_HEX", `/files/${i}/sha256`);
  }

  const filePaths = entries.map((e) => e["path"] as string);
  const setError = pathSetError(filePaths, selfPath, sidecarPaths);
  if (setError) return { ok: false, error: setError };

  return {
    ok: true,
    manifest: {
      value,
      kind,
      id,
      files: entries.map((e, i) => ({
        path: e["path"] as string,
        bytes: sizes[i]!,
        sha512: e["sha512"] as string,
        sha256: has(e, "sha256") ? (e["sha256"] as string) : null,
      })),
      selfPath,
      sidecarPaths,
      declaresSidecars,
    },
  };
}

/** C9 over admitted RelPaths (section 6.2). Paths are ASCII here, so string order is byte order. */
export function pathSetError(files: readonly string[], selfPath: string | null, sidecars: readonly string[]): AdmissionError | null {
  const err = (code: FindingCode, pointer: string): AdmissionError => ({ class: "C9", code, reason: null, pointer });
  const firstAdjacent = (code: FindingCode, test: (current: string, previous: string) => boolean): AdmissionError | null => {
    for (let i = 1; i < files.length; i++) if (test(files[i]!, files[i - 1]!)) return err(code, `/files/${i}`);
    for (let i = 1; i < sidecars.length; i++) if (test(sidecars[i]!, sidecars[i - 1]!)) return err(code, `/sidecarPaths/${i}`);
    return null;
  };
  const adjacent = firstAdjacent("NOT_SORTED", (a, b) => a < b) ?? firstAdjacent("DUPLICATE_PATH", (a, b) => a === b);
  if (adjacent) return adjacent;

  const declared: [string, string][] = [
    ...files.map((p, i): [string, string] => [p, `/files/${i}`]),
    ...(selfPath === null ? [] : [[selfPath, "/selfPath"] as [string, string]]),
    ...sidecars.map((p, j): [string, string] => [p, `/sidecarPaths/${j}`]),
  ];
  const prefixes = (p: string): string[] => {
    const segs = p.split("/");
    return segs.map((_, k) => segs.slice(0, k + 1).join("/"));
  };

  // CASE_FOLD_COLLISION: some earlier k-segment prefix folds equal but differs in bytes.
  const folded = new Map<string, string>();
  for (const [p, pointer] of declared) {
    const own = prefixes(p);
    for (const pre of own) {
      const seen = folded.get(asciiFold(pre));
      if (seen !== undefined && seen !== pre) return err("CASE_FOLD_COLLISION", pointer);
    }
    for (const pre of own) if (!folded.has(asciiFold(pre))) folded.set(asciiFold(pre), pre);
  }

  // PATH_PREFIX_CONFLICT: an earlier path is a proper segment prefix of this one, or this one of an earlier path.
  const fullPaths = new Set<string>();
  const properPrefixes = new Set<string>();
  for (const [p, pointer] of declared) {
    const own = prefixes(p).slice(0, -1);
    if (own.some((pre) => fullPaths.has(pre)) || properPrefixes.has(p)) return err("PATH_PREFIX_CONFLICT", pointer);
    fullPaths.add(p);
    for (const pre of own) properPrefixes.add(pre);
  }

  if (selfPath !== null && (files.includes(selfPath) || sidecars.includes(selfPath))) return err("SELF_PATH_CONFLICT", "/selfPath");
  for (let j = 0; j < sidecars.length; j++) if (files.includes(sidecars[j]!)) return err("SIDECAR_CONFLICT", `/sidecarPaths/${j}`);
  return null;
}
