/**
 * Closed-schema validation of every object WWIP 0.1 emits (sections 15.1 to 15.4), the consistency predicates of
 * section 15.1, and the ASCII-only rule (TU-3). Written from the specification for the tests (L6); it shares only the
 * closed vocabularies with the implementation.
 */

import {
  CASES, DOES_NOT_ESTABLISH, ESTABLISHES, FINDINGS, LIMITATIONS, LIMITS, OUTCOMES, PRIMARY_STATUSES, REASONS, ROLES, SEVERITIES, TAGS,
} from "../../src/core/vocabulary.ts";

type O = Record<string, unknown>;
const isO = (v: unknown): v is O => v !== null && typeof v === "object" && !Array.isArray(v);
const HEX512 = /^[0-9a-f]{128}$/;
const DEC = /^(?:0|[1-9][0-9]{0,19})$/;
const ID = /^[a-z0-9][a-z0-9._-]{2,127}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const RELPATH_OR_REF = /^(?:[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*|~hex:(?:[0-9a-f]{2})*)$/;

export class SchemaError extends Error {}
const fail = (where: string, what: string): never => {
  throw new SchemaError(`${where}: ${what}`);
};
const keys = (o: unknown, where: string, expected: readonly string[]): O => {
  if (!isO(o)) return fail(where, "not an object");
  const k = Object.keys(o).sort();
  const e = [...expected].sort();
  if (k.join(",") !== e.join(",")) fail(where, `members ${k.join(",")} != ${e.join(",")}`);
  return o;
};
const oneOf = (v: unknown, where: string, allowed: readonly unknown[]): void => {
  if (!allowed.includes(v)) fail(where, `value ${JSON.stringify(v)} not allowed`);
};
const dec = (v: unknown, where: string): void => {
  if (typeof v !== "string" || !DEC.test(v)) fail(where, "not a DecU64 string");
};

function descriptor(d: unknown, where: string, kind: "L0" | "L1" | "ANY"): void {
  const o = keys(d, where, ["digestAlgorithm", "canonicalization", "domain", "digest"]);
  oneOf(o["digestAlgorithm"], `${where}.digestAlgorithm`, ["SHA-512"]);
  if (typeof o["digest"] !== "string" || !HEX512.test(o["digest"])) fail(where, "digest");
  if (kind === "L0" || (kind === "ANY" && o["canonicalization"] === "NONE")) {
    oneOf(o["canonicalization"], where, ["NONE"]);
    oneOf(o["domain"], where, [null]);
  } else {
    oneOf(o["canonicalization"], where, ["RFC8785"]);
    oneOf(o["domain"], where, [TAGS.manifest, TAGS.receipt]);
  }
}

function verifier(v: unknown, where: string): void {
  const o = keys(v, where, ["name", "version", "reportedBuild"]);
  if (typeof o["name"] !== "string" || !ID.test(o["name"])) fail(where, "name");
  if (typeof o["version"] !== "string" || !VERSION.test(o["version"])) fail(where, "version");
  if (o["reportedBuild"] !== null) descriptor(o["reportedBuild"], `${where}.reportedBuild`, "ANY");
}

function assurance(a: unknown, where: string): void {
  const o = keys(a, where, ["case", "establishes", "doesNotEstablish"]);
  oneOf(o["case"], `${where}.case`, CASES);
  const ordered = (list: unknown, registry: readonly string[], w: string): void => {
    if (!Array.isArray(list)) return fail(w, "not an array");
    let last = -1;
    for (const id of list) {
      const i = registry.indexOf(id as string);
      if (i < 0 || i <= last) fail(w, `not in registry order: ${String(id)}`);
      last = i;
    }
  };
  ordered(o["establishes"], ESTABLISHES.map(([id]) => id), `${where}.establishes`);
  ordered(o["doesNotEstablish"], DOES_NOT_ESTABLISH.map(([id]) => id), `${where}.doesNotEstablish`);
}

function limitations(l: unknown, where: string, allowed: readonly string[]): void {
  if (!Array.isArray(l)) return fail(where, "not an array");
  let last = -1;
  for (const x of l) {
    const i = LIMITATIONS.indexOf(x as (typeof LIMITATIONS)[number]);
    if (i < 0 || i <= last || !allowed.includes(x as string)) fail(where, `limitation ${String(x)}`);
    last = i;
  }
}

function finding(f: unknown, where: string): void {
  const o = keys(f, where, ["code", "severity", "path", "reason", "role"]);
  const row = FINDINGS.find(([c]) => c === o["code"]);
  if (row === undefined) return fail(where, `unknown code ${String(o["code"])}`);
  oneOf(o["severity"], where, [row[1]]);
  oneOf(o["severity"], where, SEVERITIES);
  if (o["path"] !== null && (typeof o["path"] !== "string" || !RELPATH_OR_REF.test(o["path"]))) fail(where, "path");
  if (o["reason"] !== null) oneOf(o["reason"], where, REASONS);
  if (o["role"] !== null) oneOf(o["role"], where, ROLES);
}

function counts(c: unknown, where: string): void {
  if (c === null) return;
  const o = keys(c, where, ["declared", "matched", "contentMismatch", "compatibilityMismatch", "sizeMismatch", "missing", "notRegular", "unreadable", "refusedByLimit", "changedDuringVerification", "notChecked", "extraFiles", "extraNonRegular", "emptyDirectories", "unreadableDirectories", "aliased", "hardLinked"]);
  for (const [k, v] of Object.entries(o)) dec(v, `${where}.${k}`);
}

function exclusions(c: unknown, where: string): void {
  if (c === null) return;
  const o = keys(c, where, ["declared", "present", "absent", "notRegular", "contentDiffers", "unreadable", "notChecked"]);
  for (const [k, v] of Object.entries(o)) dec(v, `${where}.${k}`);
}

function fileRows(files: unknown, where: string): void {
  if (files === null) return;
  if (!Array.isArray(files)) return fail(where, "files");
  files.forEach((f, i) => {
    const o = keys(f, `${where}[${i}]`, ["path", "status", "reason", "content", "compatibility"]);
    oneOf(o["status"], where, PRIMARY_STATUSES);
    if (o["reason"] !== null) oneOf(o["reason"], where, REASONS);
    oneOf(o["content"], where, ["MATCHED", "MISMATCHED", "NOT_EVALUATED"]);
    oneOf(o["compatibility"], where, ["MATCHED", "MISMATCHED", "NOT_EVALUATED", "NOT_DECLARED"]);
  });
}

function coverage(c: unknown, where: string): void {
  if (c === null) return;
  const o = keys(c, where, ["scope", "complete", "counts", "exclusions"]);
  oneOf(o["scope"], where, ["NOT_EVALUATED", "PARTIAL", "FULL"]);
  oneOf(o["complete"], where, [true, false]);
  counts(o["counts"], `${where}.counts`);
  exclusions(o["exclusions"], `${where}.exclusions`);
}

function limitsObject(l: unknown, where: string): void {
  const o = keys(l, where, Object.keys(LIMITS));
  for (const [k, v] of Object.entries(LIMITS)) oneOf(o[k], `${where}.${k}`, [v.toString()]);
}

/** Section 15.1: closed schema of a verification result, then the consistency predicates. */
export function validateResult(r: unknown): void {
  const o = keys(r, "result", ["type", "resultVersion", "profileVersion", "operation", "outcome", "verifier", "limits", "manifest", "expectation", "fingerprint", "coverage", "files", "findings", "authenticity", "assurance", "limitations", "receipt"]);
  oneOf(o["type"], "type", ["walletwall.integrity.verification-result"]);
  oneOf(o["resultVersion"], "resultVersion", ["0.1"]);
  oneOf(o["profileVersion"], "profileVersion", ["0.1"]);
  oneOf(o["operation"], "operation", ["FINGERPRINT", "CHECK_MANIFEST"]);
  oneOf(o["outcome"], "outcome", OUTCOMES);
  verifier(o["verifier"], "verifier");
  limitsObject(o["limits"], "limits");
  if (o["manifest"] !== null) {
    const m = keys(o["manifest"], "manifest", ["admission", "error", "identity"]);
    oneOf(m["admission"], "manifest.admission", ["ADMITTED", "REFUSED", "NOT_READ"]);
    if (m["error"] !== null) {
      const e = keys(m["error"], "manifest.error", ["class", "code", "reason", "pointer"]);
      oneOf(e["class"], "manifest.error.class", ["C0", "C1", "C2", "C3", "C3a", "C4", "C5", "C6", "C7", "C8", "C9"]);
    }
    if (m["identity"] !== null) descriptor(m["identity"], "manifest.identity", "L1");
  }
  const x = keys(o["expectation"], "expectation", ["source", "comparison", "error"]);
  oneOf(x["source"], "expectation.source", ["NONE", "ARGUMENT", "SUMS_FILE"]);
  oneOf(x["comparison"], "expectation.comparison", ["MATCH", "MISMATCH", "NOT_COMPARED"]);
  if (x["error"] !== null) {
    const e = keys(x["error"], "expectation.error", ["class", "code", "reason"]);
    oneOf(e["class"], "expectation.error.class", ["E0", "E1", "E2", "E3", "E4"]);
  }
  if (o["fingerprint"] !== null) {
    const f = keys(o["fingerprint"], "fingerprint", ["status", "reason", "descriptor"]);
    oneOf(f["status"], "fingerprint.status", ["MATCH", "NOT_COMPARED", "MISMATCH", "MISSING", "UNREADABLE", "REFUSED", "CHANGED_DURING_VERIFICATION", "NOT_EVALUATED", "NOT_CHECKED"]);
    if (f["descriptor"] !== null) descriptor(f["descriptor"], "fingerprint.descriptor", "L0");
  }
  coverage(o["coverage"], "coverage");
  fileRows(o["files"], "files");
  if (!Array.isArray(o["findings"])) fail("findings", "not an array");
  (o["findings"] as unknown[]).forEach((f, i) => finding(f, `findings[${i}]`));
  oneOf(o["authenticity"], "authenticity", ["NOT_ESTABLISHED"]);
  assurance(o["assurance"], "assurance");
  limitations(o["limitations"], "limitations", ["NO_SIGNATURE", "SELF_REPORTED_BUILD", "EXPECTATION_SOURCE_NOT_AUTHENTICATED", "NO_EXTERNAL_COMMITMENT", "NOT_RACE_FREE", "DEFAULT_STREAM_ONLY"]);
  const rc = keys(o["receipt"], "receipt", ["status", "identity"]);
  oneOf(rc["status"], "receipt.status", ["NOT_REQUESTED", "NOT_ELIGIBLE", "WRITTEN", "FAILED"]);
  if (rc["identity"] !== null) descriptor(rc["identity"], "receipt.identity", "L1");
  assertAscii(r);
  const broken = consistencyViolations(o);
  if (broken.length > 0) fail("consistency", broken.join("; "));
}

const MANIFEST_CODES = new Set(["INPUT_NOT_FOUND", "INPUT_UNREADABLE", "INPUT_IS_LINK", "INPUT_WRONG_TYPE", "INPUT_IDENTITY_UNAVAILABLE", "INPUT_CHANGED_DURING_READ", "MANIFEST_TOO_LARGE", "BOM_NOT_ALLOWED", "INVALID_UTF8", "JSON_SYNTAX", "DUPLICATE_MEMBER", "NESTING_TOO_DEEP", "LONE_SURROGATE", "NOT_AN_OBJECT", "WRONG_TYPE", "UNSUPPORTED_VERSION", "UNKNOWN_MEMBER", "MISSING_MEMBER", "NUMBER_NOT_ALLOWED", "WRONG_JSON_TYPE", "FILES_EMPTY", "TOO_MANY_FILES", "SIDECARS_EMPTY", "TOO_MANY_SIDECARS", "INVALID_KIND", "INVALID_ID", "INVALID_PATH", "INVALID_DECIMAL", "DECIMAL_OUT_OF_RANGE", "INVALID_HEX", "NOT_SORTED", "DUPLICATE_PATH", "CASE_FOLD_COLLISION", "PATH_PREFIX_CONFLICT", "SELF_PATH_CONFLICT", "SIDECAR_CONFLICT"]);

/** The eight consistency predicates of section 15.1 (the empty list when all hold). */
export function consistencyViolations(r: O): string[] {
  const v: string[] = [];
  const findings = r["findings"] as O[];
  const check = r["operation"] === "CHECK_MANIFEST";
  if ((r["manifest"] !== null) !== check || (r["coverage"] !== null) !== check || (r["fingerprint"] !== null) === check) v.push("1 operation members");
  if (check) {
    const m = r["manifest"] as O;
    if ((m["identity"] !== null) !== (m["admission"] === "ADMITTED")) v.push("2 identity iff ADMITTED");
    const admissionFindings = findings.filter((f) => f["role"] === "MANIFEST" && MANIFEST_CODES.has(f["code"] as string));
    if ((m["error"] !== null) !== (m["admission"] === "REFUSED")) v.push("2 error iff REFUSED");
    if (m["error"] !== null) {
      const e = m["error"] as O;
      if (admissionFindings.length !== 1 || admissionFindings[0]!["code"] !== e["code"] || admissionFindings[0]!["reason"] !== e["reason"]) v.push("2 error finding");
    } else if (admissionFindings.length !== 0) v.push("2 admission finding without error");
  }
  const x = r["expectation"] as O;
  const expFindings = findings.filter((f) => f["role"] === "EXPECTATION_FILE" || f["role"] === "EXPECTATION_ARGUMENT");
  if ((x["error"] !== null) !== (expFindings.length === 1) || expFindings.length > 1) v.push("3 expectation error iff one finding");
  if (x["error"] !== null) {
    const e = x["error"] as O;
    if (expFindings[0]?.["code"] !== e["code"] || expFindings[0]?.["reason"] !== e["reason"] || x["source"] === "NONE" || x["comparison"] !== "NOT_COMPARED") v.push("3 expectation error shape");
  }
  const mismatch = findings.some((f) => f["code"] === "EXPECTATION_MISMATCH");
  if ((x["comparison"] === "MISMATCH") !== mismatch) v.push("4 MISMATCH iff EXPECTATION_MISMATCH");
  if (mismatch && (x["error"] !== null || (check && (r["manifest"] as O)["admission"] !== "ADMITTED"))) v.push("4 mismatch is a comparison");
  if (x["source"] === "NONE" && (x["comparison"] !== "NOT_COMPARED" || x["error"] !== null)) v.push("5 NONE");
  if (check) {
    const c = r["coverage"] as O;
    const ne = c["scope"] === "NOT_EVALUATED";
    if ((c["counts"] === null) !== ne || (c["exclusions"] === null) !== ne || (r["files"] === null) !== ne) v.push("6 null iff NOT_EVALUATED");
    if (c["complete"] !== (c["scope"] === "FULL" && r["outcome"] === "SUCCESS")) v.push("6 complete");
  }
  if (!check) {
    const f = r["fingerprint"] as O;
    if ((f["descriptor"] !== null) !== ["MATCH", "MISMATCH", "NOT_COMPARED"].includes(f["status"] as string)) v.push("7 descriptor");
  }
  const rc = r["receipt"] as O;
  if ((rc["identity"] !== null) !== (rc["status"] === "WRITTEN")) v.push("8 receipt identity");
  return v;
}

/** Section 15.2. */
export function validateReceipt(r: unknown): void {
  const o = keys(r, "receipt", ["type", "receiptVersion", "profileVersion", "operation", "outcome", "verifier", "limits", "coverage", "authenticity", "assurance", "expectation", "limitations", "subject", "files", "checkedAt", "statement"]);
  oneOf(o["type"], "type", ["walletwall.integrity.verification-receipt"]);
  oneOf(o["receiptVersion"], "receiptVersion", ["0.1"]);
  oneOf(o["outcome"], "outcome", ["SUCCESS", "NEGATIVE", "INDETERMINATE"]);
  verifier(o["verifier"], "verifier");
  limitsObject(o["limits"], "limits");
  coverage(o["coverage"], "coverage");
  assurance(o["assurance"], "assurance");
  const x = keys(o["expectation"], "expectation", ["source", "comparison"]);
  oneOf(x["source"], "expectation.source", ["NONE", "ARGUMENT", "SUMS_FILE"]);
  limitations(o["limitations"], "limitations", LIMITATIONS);
  const s = keys(o["subject"], "subject", ["kind", "identity"]);
  oneOf(s["kind"], "subject.kind", ["FILE", "MANIFEST"]);
  descriptor(s["identity"], "subject.identity", s["kind"] === "FILE" ? "L0" : "L1");
  if (o["files"] !== "OMITTED") fileRows(o["files"], "files");
  if (o["checkedAt"] !== "OMITTED") {
    const c = keys(o["checkedAt"], "checkedAt", ["value", "source"]);
    if (typeof c["value"] !== "string" || !UTC.test(c["value"])) fail("checkedAt", "value");
    oneOf(c["source"], "checkedAt.source", ["DEVICE_CLOCK_UNAUTHENTICATED"]);
  }
  oneOf(o["statement"], "statement", ["This receipt is an unsigned report by the software named in it, made on the device that ran it. It is not an independent certification."]);
  assertAscii(r);
}

/** Section 15.3. */
export function validateRun(r: unknown): void {
  const o = keys(r, "run", ["type", "runVersion", "profileVersion", "outcome", "verifier", "limits", "vectorFile", "counts", "failures", "findings", "limitations"]);
  oneOf(o["type"], "type", ["walletwall.integrity.conformance-run"]);
  oneOf(o["outcome"], "outcome", ["SUCCESS", "NEGATIVE", "REFUSED", "NO_INPUT", "INTERRUPTED"]);
  verifier(o["verifier"], "verifier");
  keys(o["limits"], "limits", ["vectorFileBytes", "vectorNestingDepth", "hashChunkBytes"]);
  const vf = keys(o["vectorFile"], "vectorFile", ["descriptor"]);
  if (vf["descriptor"] !== null) descriptor(vf["descriptor"], "vectorFile.descriptor", "L0");
  if (o["counts"] !== null) {
    const c = keys(o["counts"], "counts", ["total", "passed", "failed", "notRun"]);
    for (const v of Object.values(c)) dec(v, "counts");
    if (BigInt(c["total"] as string) !== BigInt(c["passed"] as string) + BigInt(c["failed"] as string) + BigInt(c["notRun"] as string)) fail("counts", "total != passed + failed + notRun");
  }
  if (!Array.isArray(o["failures"])) fail("failures", "not an array");
  (o["findings"] as unknown[]).forEach((f, i) => finding(f, `findings[${i}]`));
  limitations(o["limitations"], "limitations", ["NO_SIGNATURE", "SELF_REPORTED_BUILD"]);
  assertAscii(r);
}

/** TU-3: every member name and string value is printable ASCII; no JSON number anywhere. */
export function assertAscii(v: unknown, where = "$"): void {
  if (typeof v === "number") throw new SchemaError(`${where}: JSON number`);
  if (typeof v === "string") {
    if (!/^[\x20-\x7e]*$/.test(v)) throw new SchemaError(`${where}: non-ASCII string`);
    return;
  }
  if (Array.isArray(v)) v.forEach((x, i) => assertAscii(x, `${where}[${i}]`));
  else if (isO(v)) for (const [k, x] of Object.entries(v)) {
    if (!/^[\x20-\x7e]+$/.test(k)) throw new SchemaError(`${where}: non-ASCII member`);
    assertAscii(x, `${where}.${k}`);
  }
}
