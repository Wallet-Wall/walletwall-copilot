/**
 * Outcome (LC-6), scope and completeness (LC-7), assurance selection (AS-3, AS-4, AS-8), limitations (section 15.4),
 * receipt eligibility (RE-2) and exit codes (section 16.2). Pure functions of data.
 */

import {
  DOES_NOT_ESTABLISH, ESTABLISHES, LIMITATIONS, SEVERITIES, severityOf, severityRank,
  type AssuranceCase, type Comparison, type EstablishId, type FindingCode, type FingerprintStatus, type Limitation,
  type NotEstablishId, type Outcome, type ScopeStatus, type Severity, type Source,
} from "./vocabulary.ts";

/** LC-6: the highest-ranked severity among the findings decides; nothing above NOTICE gives SUCCESS. */
export function outcomeOf(codes: readonly FindingCode[]): Outcome {
  let top: Severity = "NOTICE";
  for (const c of codes) {
    const s = severityOf(c);
    if (severityRank(s) < severityRank(top)) top = s;
  }
  return OUTCOME_BY_SEVERITY[top];
}
const OUTCOME_BY_SEVERITY: Readonly<Record<Severity, Outcome>> = {
  INTERRUPTION: "INTERRUPTED",
  INPUT_UNAVAILABLE: "NO_INPUT",
  REFUSAL: "REFUSED",
  INVALIDATING: "INDETERMINATE",
  DEFINITIVE: "NEGATIVE",
  INDETERMINATE: "INDETERMINATE",
  NOTICE: "SUCCESS",
};
export const OUTCOME_FOR_SEVERITY = OUTCOME_BY_SEVERITY;

/** LC-7. */
export function scopeOf(evaluationStarted: boolean, codes: readonly FindingCode[]): ScopeStatus {
  if (!evaluationStarted) return "NOT_EVALUATED";
  const unresolved = codes.some((c) => ["INDETERMINATE", "INVALIDATING", "INTERRUPTION"].includes(severityOf(c)));
  return unresolved ? "PARTIAL" : "FULL";
}

export interface AssuranceInput {
  readonly operation: "FINGERPRINT" | "CHECK_MANIFEST";
  readonly outcome: Outcome;
  readonly codes: readonly FindingCode[];
  readonly source: Source;
  readonly comparison: Comparison;
  /** FINGERPRINT only. */
  readonly fingerprintStatus: FingerprintStatus | null;
  /** CHECK_MANIFEST only. */
  readonly scope: ScopeStatus | null;
  readonly complete: boolean;
  readonly manifestAdmitted: boolean;
  readonly declaresSidecars: boolean;
  /** AS-8: whether the object carrying the assurance has a `files` array. */
  readonly listsFiles: boolean;
}

export interface Assurance {
  readonly case: AssuranceCase;
  readonly establishes: readonly EstablishId[];
  readonly doesNotEstablish: readonly NotEstablishId[];
}

/** AS-3: exactly one case for every result. */
export function assuranceCase(a: AssuranceInput): AssuranceCase {
  if (a.operation === "FINGERPRINT") {
    if (a.outcome === "INTERRUPTED") return "FP_INTERRUPTED";
    if (a.fingerprintStatus === "MATCH") return "FP_MATCH";
    if (a.fingerprintStatus === "MISMATCH") return "FP_MISMATCH";
    if (a.fingerprintStatus === "NOT_COMPARED") return "FP_DIGEST_ONLY";
    return "FP_NO_DIGEST";
  }
  if (a.outcome === "INTERRUPTED") return "CM_INTERRUPTED";
  if (a.outcome === "REFUSED" || a.outcome === "NO_INPUT") return "CM_NOT_EVALUATED";
  if (a.outcome === "INDETERMINATE") return "CM_INDETERMINATE";
  if (a.outcome === "NEGATIVE") return a.codes.includes("EXPECTATION_MISMATCH") ? "CM_MANIFEST_MISMATCH" : "CM_DISCREPANCY";
  return a.comparison === "MATCH" ? "CM_COMPLETE_EXPECTED" : "CM_COMPLETE_UNANCHORED";
}

const BASE: Readonly<Record<AssuranceCase, readonly EstablishId[]>> = {
  FP_MATCH: ["E_DIGEST", "E_FILE_MATCHES_EXPECTED"],
  FP_MISMATCH: ["E_DIGEST", "E_FILE_DIFFERS_FROM_EXPECTED"],
  FP_DIGEST_ONLY: ["E_DIGEST"],
  FP_NO_DIGEST: ["E_NO_DIGEST"],
  FP_INTERRUPTED: ["E_INTERRUPTED"],
  CM_COMPLETE_EXPECTED: ["E_MANIFEST_IDENTITY", "E_MANIFEST_MATCHES_EXPECTED", "E_SCOPE_MATCHES_MANIFEST"],
  CM_COMPLETE_UNANCHORED: ["E_MANIFEST_IDENTITY", "E_SCOPE_MATCHES_MANIFEST"],
  CM_MANIFEST_MISMATCH: ["E_MANIFEST_IDENTITY", "E_MANIFEST_DIFFERS_FROM_EXPECTED"],
  CM_DISCREPANCY: ["E_MANIFEST_IDENTITY", "E_FILE_COUNTS", "E_DISCREPANCY"],
  CM_INDETERMINATE: ["E_MANIFEST_IDENTITY"],
  CM_NOT_EVALUATED: ["E_STOPPED"],
  CM_INTERRUPTED: ["E_INTERRUPTED"],
};

const hasDigest = (s: FingerprintStatus | null): boolean => s === "MATCH" || s === "MISMATCH" || s === "NOT_COMPARED";

/** AS-4, for the object described by `a` (AS-8). */
export function selectAssurance(a: AssuranceInput): Assurance {
  const c = assuranceCase(a);
  const est = new Set<EstablishId>(BASE[c]);
  const evaluated = a.scope !== null && a.scope !== "NOT_EVALUATED";
  const match = a.comparison === "MATCH";
  if (c === "CM_DISCREPANCY") {
    if (match) est.add("E_MANIFEST_MATCHES_EXPECTED");
    if (a.listsFiles) est.add("E_FILE_STATUSES");
  }
  if (c === "CM_INDETERMINATE" || c === "CM_INTERRUPTED") {
    if (c === "CM_INTERRUPTED" && a.manifestAdmitted) est.add("E_MANIFEST_IDENTITY");
    if (match) est.add("E_MANIFEST_MATCHES_EXPECTED");
    if (evaluated) est.add("E_FILE_COUNTS");
    if (a.listsFiles) est.add("E_FILE_STATUSES");
  }
  if (c === "CM_NOT_EVALUATED") {
    if (a.manifestAdmitted) est.add("E_MANIFEST_IDENTITY");
    if (match) est.add("E_MANIFEST_MATCHES_EXPECTED");
  }
  const cm = a.operation === "CHECK_MANIFEST";
  const not = new Set<NotEstablishId>(["N_AUTHENTICITY", "N_PROVENANCE", "N_FRESHNESS", "N_FACTUAL_VALIDITY", "N_CERTIFICATION", "N_TIME"]);
  if (a.source !== "NONE") not.add("N_EXPECTATION_SOURCE");
  if (cm && a.source === "NONE" && a.manifestAdmitted) not.add("N_MANIFEST_ANCHOR");
  if (c === "FP_DIGEST_ONLY") not.add("N_NOTHING_COMPARED");
  if (cm && evaluated) not.add("N_OUTSIDE_SCOPE");
  if (cm && evaluated && a.declaresSidecars) not.add("N_SIDECAR_CONTENT");
  const metadata = cm ? evaluated : hasDigest(a.fingerprintStatus);
  if (metadata) {
    not.add("N_METADATA");
    not.add("N_LATER_STATE");
  }
  if (c === "FP_MISMATCH" || c === "CM_MANIFEST_MISMATCH" || c === "CM_DISCREPANCY") not.add("N_MISMATCH_CAUSE");
  if (cm && a.codes.some((x) => ["INDETERMINATE", "INVALIDATING", "INTERRUPTION"].includes(severityOf(x)))) not.add("N_UNRESOLVED");
  if ((!cm && !hasDigest(a.fingerprintStatus)) || (cm && !evaluated)) not.add("N_INPUT_CONTENT");
  return {
    case: c,
    establishes: ESTABLISHES.map(([id]) => id).filter((id) => est.has(id)),
    doesNotEstablish: DOES_NOT_ESTABLISH.map(([id]) => id).filter((id) => not.has(id)),
  };
}

/** Section 15.4 limitations, in registry order. */
export function limitationsFor(source: Source, timedReceipt: boolean): Limitation[] {
  const set = new Set<Limitation>(["NO_SIGNATURE", "SELF_REPORTED_BUILD", "NOT_RACE_FREE", "DEFAULT_STREAM_ONLY"]);
  set.add(source === "NONE" ? "NO_EXTERNAL_COMMITMENT" : "EXPECTATION_SOURCE_NOT_AUTHENTICATED");
  if (timedReceipt) set.add("TIME_NOT_AUTHENTICATED");
  return LIMITATIONS.filter((l) => set.has(l));
}

/** RE-2. */
export function receiptEligible(outcome: Outcome, subjectExists: boolean): boolean {
  return (outcome === "SUCCESS" || outcome === "NEGATIVE" || outcome === "INDETERMINATE") && subjectExists;
}

/** EX-3: the outcome's code, with 73 replacing 0, 1, 2, 3 and 66 when an output failed (130 is never replaced). */
export function exitCodeFor(outcome: Outcome, outputFailed: boolean): number {
  const code = EXIT_BY_OUTCOME[outcome];
  if (outputFailed && code !== 130) return 73;
  return code;
}
const EXIT_BY_OUTCOME: Readonly<Record<Outcome, number>> = { SUCCESS: 0, NEGATIVE: 1, INDETERMINATE: 3, REFUSED: 2, NO_INPUT: 66, INTERRUPTED: 130 };
export const EXIT_CODES = EXIT_BY_OUTCOME;

/** EX-2: precedence among simultaneous conditions. */
export const EXIT_PRECEDENCE = [70, 64, 130, 73, 66, 2, 1, 3, 0] as const;
export function combineExit(codes: readonly number[]): number {
  for (const c of EXIT_PRECEDENCE) if (codes.includes(c)) return c;
  return 0;
}

export const SEVERITY_LIST = SEVERITIES;
