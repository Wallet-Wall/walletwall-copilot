/**
 * Output objects: findings and their order (OS-3), descriptors, the verification result (section 15.1), the receipt
 * (section 15.2) and the conformance run (section 15.3). Every object is closed, has no JSON number and is ASCII-only
 * (TU-3); every value comes from a closed vocabulary, a grammar, hexadecimal or a decimal string. Pure.
 */

import { compareAscii } from "./bytes.ts";
import { assuranceCase, limitationsFor, outcomeOf, scopeOf, selectAssurance, type Assurance } from "./outcome.ts";
import {
  LIMITS, PROFILE_VERSION, RECEIPT_STATEMENT, RUN_LIMITS, STATUS_COUNT, TAGS, TYPES, findingOrder, reasonOrder, roleOrder, severityOf,
  type Admission, type Comparison, type ExpectationClass, type FindingCode, type FingerprintStatus, type Limitation, type ManifestClass,
  type Outcome, type PrimaryStatus, type Reason, type ReceiptStatus, type Role, type ScopeStatus, type Severity, type Source,
} from "./vocabulary.ts";

export interface Finding {
  readonly code: FindingCode;
  readonly severity: Severity;
  readonly path: string | null;
  readonly reason: Reason | null;
  readonly role: Role | null;
}

export function finding(code: FindingCode, path: string | null = null, reason: Reason | null = null, role: Role | null = null): Finding {
  return { code, severity: severityOf(code), path, reason, role };
}

/** OS-3: run findings first, then path bytes, code order, reason order (null first), role order (null first). */
export function sortFindings(list: readonly Finding[]): Finding[] {
  const nullFirst = <T>(a: T | null, b: T | null, order: (x: T) => number): number => (a === null ? (b === null ? 0 : -1) : b === null ? 1 : order(a) - order(b));
  return [...list].sort((a, b) => {
    if (a.path === null || b.path === null) {
      if (a.path !== b.path) return a.path === null ? -1 : 1;
    } else {
      const p = compareAscii(a.path, b.path);
      if (p !== 0) return p;
    }
    return findingOrder(a.code) - findingOrder(b.code) || nullFirst(a.reason, b.reason, reasonOrder) || nullFirst(a.role, b.role, roleOrder);
  });
}

export interface Descriptor {
  readonly digestAlgorithm: "SHA-512";
  readonly canonicalization: "NONE" | "RFC8785";
  readonly domain: string | null;
  readonly digest: string;
}
export const l0Descriptor = (digest: string): Descriptor => ({ digestAlgorithm: "SHA-512", canonicalization: "NONE", domain: null, digest });
export const l1Descriptor = (domain: string, digest: string): Descriptor => ({ digestAlgorithm: "SHA-512", canonicalization: "RFC8785", domain, digest });

export interface VerifierInfo {
  readonly name: string;
  readonly version: string;
  readonly reportedBuild: Descriptor | null;
}

export function limitsObject(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(LIMITS)) out[k] = v.toString();
  return out;
}

export interface FileRow {
  readonly path: string;
  readonly status: PrimaryStatus;
  readonly reason: Reason | null;
  readonly content: "MATCHED" | "MISMATCHED" | "NOT_EVALUATED";
  readonly compatibility: "MATCHED" | "MISMATCHED" | "NOT_EVALUATED" | "NOT_DECLARED";
}

export interface ExclusionTally {
  declared: number;
  present: number;
  absent: number;
  notRegular: number;
  contentDiffers: number;
  unreadable: number;
  notChecked: number;
}

export interface ManifestPart {
  readonly admission: Admission;
  readonly error: { readonly class: ManifestClass; readonly code: FindingCode; readonly reason: Reason | null; readonly pointer: string | null } | null;
  readonly identity: Descriptor | null;
}

export interface ExpectationPart {
  readonly source: Source;
  readonly comparison: Comparison;
  readonly error: { readonly class: ExpectationClass; readonly code: FindingCode; readonly reason: Reason | null } | null;
}

export interface ResultObject {
  readonly type: string;
  readonly resultVersion: string;
  readonly profileVersion: string;
  readonly operation: "FINGERPRINT" | "CHECK_MANIFEST";
  readonly outcome: Outcome;
  readonly verifier: VerifierInfo;
  readonly limits: Record<string, string>;
  readonly manifest: ManifestPart | null;
  readonly expectation: ExpectationPart;
  readonly fingerprint: { readonly status: FingerprintStatus; readonly reason: Reason | null; readonly descriptor: Descriptor | null } | null;
  readonly coverage: { readonly scope: ScopeStatus; readonly complete: boolean; readonly counts: Record<string, string> | null; readonly exclusions: Record<string, string> | null } | null;
  readonly files: readonly FileRow[] | null;
  readonly findings: readonly Finding[];
  readonly authenticity: "NOT_ESTABLISHED";
  readonly assurance: Assurance;
  readonly limitations: readonly Limitation[];
  readonly receipt: { readonly status: ReceiptStatus; readonly identity: Descriptor | null };
}

/** The parts of a CHECK_MANIFEST result that ASSEMBLY derives from. */
export interface CheckAssembly {
  readonly verifier: VerifierInfo;
  readonly manifest: ManifestPart;
  readonly expectation: ExpectationPart;
  readonly evaluationStarted: boolean;
  readonly files: readonly FileRow[] | null;
  readonly exclusions: ExclusionTally | null;
  readonly findings: readonly Finding[];
  readonly declaresSidecars: boolean;
  readonly receiptRequested: boolean;
}

const COUNTED: readonly [string, FindingCode][] = [
  ["extraFiles", "EXTRA_FILE"], ["extraNonRegular", "EXTRA_NON_REGULAR"], ["emptyDirectories", "EMPTY_DIRECTORY"],
  ["unreadableDirectories", "SCOPE_DIRECTORY_UNREADABLE"], ["aliased", "ALIASED_PHYSICAL_FILE"], ["hardLinked", "HARD_LINK_PRESENT"],
];

/** CT-2 and CT-4: counts taken only from the statuses and findings of the same result (CT-5). */
export function countsOf(files: readonly FileRow[], findings: readonly Finding[]): Record<string, string> {
  const counts: Record<string, string> = { declared: files.length.toString() };
  for (const [status, member] of Object.entries(STATUS_COUNT)) counts[member] = files.filter((f) => f.status === status).length.toString();
  for (const [member, code] of COUNTED) counts[member] = findings.filter((f) => f.code === code).length.toString();
  return counts;
}

export function exclusionCounts(t: ExclusionTally): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(t) as [string, number][]) out[k] = v.toString();
  return out;
}

export function assembleCheck(a: CheckAssembly): ResultObject {
  const findings = sortFindings(a.findings);
  const codes = findings.map((f) => f.code);
  const outcome = outcomeOf(codes);
  const scope = scopeOf(a.evaluationStarted, codes);
  const evaluated = scope !== "NOT_EVALUATED";
  const complete = scope === "FULL" && outcome === "SUCCESS";
  const files = evaluated ? a.files ?? [] : null;
  const assurance = selectAssurance({
    operation: "CHECK_MANIFEST", outcome, codes, source: a.expectation.source, comparison: a.expectation.comparison, fingerprintStatus: null,
    scope, complete, manifestAdmitted: a.manifest.admission === "ADMITTED", declaresSidecars: a.declaresSidecars, listsFiles: files !== null,
  });
  return {
    type: TYPES.result, resultVersion: PROFILE_VERSION, profileVersion: PROFILE_VERSION, operation: "CHECK_MANIFEST", outcome,
    verifier: a.verifier, limits: limitsObject(), manifest: a.manifest, expectation: a.expectation, fingerprint: null,
    coverage: {
      scope, complete,
      counts: evaluated ? countsOf(files ?? [], findings) : null,
      exclusions: evaluated && a.exclusions !== null ? exclusionCounts(a.exclusions) : null,
    },
    files, findings, authenticity: "NOT_ESTABLISHED", assurance, limitations: limitationsFor(a.expectation.source, false),
    receipt: { status: a.receiptRequested ? "NOT_ELIGIBLE" : "NOT_REQUESTED", identity: null },
  };
}

export interface FingerprintAssembly {
  readonly verifier: VerifierInfo;
  readonly expectation: ExpectationPart;
  readonly status: FingerprintStatus;
  readonly reason: Reason | null;
  readonly digest: string | null;
  readonly findings: readonly Finding[];
  readonly receiptRequested: boolean;
}

export function assembleFingerprint(a: FingerprintAssembly): ResultObject {
  const findings = sortFindings(a.findings);
  const codes = findings.map((f) => f.code);
  const outcome = outcomeOf(codes);
  const assurance = selectAssurance({
    operation: "FINGERPRINT", outcome, codes, source: a.expectation.source, comparison: a.expectation.comparison, fingerprintStatus: a.status,
    scope: null, complete: false, manifestAdmitted: false, declaresSidecars: false, listsFiles: false,
  });
  return {
    type: TYPES.result, resultVersion: PROFILE_VERSION, profileVersion: PROFILE_VERSION, operation: "FINGERPRINT", outcome,
    verifier: a.verifier, limits: limitsObject(), manifest: null, expectation: a.expectation,
    fingerprint: { status: a.status, reason: a.reason, descriptor: a.digest === null ? null : l0Descriptor(a.digest) },
    coverage: null, files: null, findings, authenticity: "NOT_ESTABLISHED", assurance,
    limitations: limitationsFor(a.expectation.source, false),
    receipt: { status: a.receiptRequested ? "NOT_ELIGIBLE" : "NOT_REQUESTED", identity: null },
  };
}

export interface ReceiptObject {
  readonly type: string;
  readonly receiptVersion: string;
  readonly profileVersion: string;
  readonly operation: ResultObject["operation"];
  readonly outcome: Outcome;
  readonly verifier: VerifierInfo;
  readonly limits: Record<string, string>;
  readonly coverage: ResultObject["coverage"];
  readonly authenticity: "NOT_ESTABLISHED";
  readonly assurance: Assurance;
  readonly expectation: { readonly source: Source; readonly comparison: Comparison };
  readonly limitations: readonly Limitation[];
  readonly subject: { readonly kind: "FILE" | "MANIFEST"; readonly identity: Descriptor };
  readonly files: readonly FileRow[] | null | "OMITTED";
  readonly checkedAt: "OMITTED" | { readonly value: string; readonly source: "DEVICE_CLOCK_UNAUTHENTICATED" };
  readonly statement: string;
}

/** Section 15.2 and AS-8: the receipt's assurance is selected for the receipt itself. Requires an eligible result. */
export function buildReceipt(result: ResultObject, options: { readonly files: boolean; readonly checkedAt: string | null; readonly declaresSidecars: boolean }): ReceiptObject {
  const subject = result.operation === "FINGERPRINT"
    ? { kind: "FILE" as const, identity: result.fingerprint!.descriptor! }
    : { kind: "MANIFEST" as const, identity: result.manifest!.identity! };
  const files = result.operation === "CHECK_MANIFEST" && options.files ? result.files : "OMITTED";
  const codes = result.findings.map((f) => f.code);
  const assurance = selectAssurance({
    operation: result.operation, outcome: result.outcome, codes, source: result.expectation.source, comparison: result.expectation.comparison,
    fingerprintStatus: result.fingerprint?.status ?? null, scope: result.coverage?.scope ?? null, complete: result.coverage?.complete ?? false,
    manifestAdmitted: result.manifest?.admission === "ADMITTED", declaresSidecars: options.declaresSidecars, listsFiles: Array.isArray(files),
  });
  return {
    type: TYPES.receipt, receiptVersion: PROFILE_VERSION, profileVersion: PROFILE_VERSION, operation: result.operation, outcome: result.outcome,
    verifier: result.verifier, limits: result.limits, coverage: result.coverage, authenticity: "NOT_ESTABLISHED", assurance,
    expectation: { source: result.expectation.source, comparison: result.expectation.comparison },
    limitations: limitationsFor(result.expectation.source, options.checkedAt !== null),
    subject, files,
    checkedAt: options.checkedAt === null ? "OMITTED" : { value: options.checkedAt, source: "DEVICE_CLOCK_UNAUTHENTICATED" },
    statement: RECEIPT_STATEMENT,
  };
}

export function withReceipt(result: ResultObject, status: ReceiptStatus, digest: string | null): ResultObject {
  return { ...result, receipt: { status, identity: digest === null ? null : l1Descriptor(TAGS.receipt, digest) } };
}

export interface RunObject {
  readonly type: string;
  readonly runVersion: string;
  readonly profileVersion: string;
  readonly outcome: Outcome;
  readonly verifier: VerifierInfo;
  readonly limits: Record<string, string>;
  readonly vectorFile: { readonly descriptor: Descriptor | null };
  readonly counts: { readonly total: string; readonly passed: string; readonly failed: string; readonly notRun: string } | null;
  readonly failures: readonly string[];
  readonly findings: readonly Finding[];
  readonly limitations: readonly Limitation[];
}

/** Section 15.3: total = passed + failed + notRun, where notRun counts the vectors an interruption left unevaluated. */
export function assembleRun(a: {
  readonly verifier: VerifierInfo;
  readonly vectorDigest: string | null;
  readonly counts: { readonly total: number; readonly passed: number; readonly failed: number } | null;
  readonly failures: readonly string[];
  readonly findings: readonly Finding[];
}): RunObject {
  const findings = sortFindings(a.findings);
  const codes = findings.map((f) => f.code);
  let outcome = outcomeOf(codes);
  if (outcome === "SUCCESS" && a.counts !== null && a.counts.failed > 0) outcome = "NEGATIVE";
  return {
    type: TYPES.run, runVersion: PROFILE_VERSION, profileVersion: PROFILE_VERSION, outcome, verifier: a.verifier,
    limits: Object.fromEntries(Object.entries(RUN_LIMITS).map(([k, v]) => [k, v.toString()])),
    vectorFile: { descriptor: a.vectorDigest === null ? null : l0Descriptor(a.vectorDigest) },
    counts: a.counts === null ? null : {
      total: a.counts.total.toString(), passed: a.counts.passed.toString(), failed: a.counts.failed.toString(),
      notRun: (a.counts.total - a.counts.passed - a.counts.failed).toString(),
    },
    failures: [...a.failures].sort(compareAscii),
    findings, limitations: ["NO_SIGNATURE", "SELF_REPORTED_BUILD"],
  };
}

export { assuranceCase };
