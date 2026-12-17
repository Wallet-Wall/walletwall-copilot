/**
 * WWIP 0.1 closed vocabularies, registries and limits (spec/INTEGRITY_PROFILE.md sections 8, 15.4, 15.5 and 17).
 *
 * Every list here is closed and its order is normative: results are sorted by it (OS-3). Nothing outside these lists is
 * ever emitted (CN-1). Pure data: no I/O, no clock, no randomness.
 */

export const PROFILE_VERSION = "0.1";

export const TYPES = {
  manifest: "walletwall.integrity.manifest",
  result: "walletwall.integrity.verification-result",
  receipt: "walletwall.integrity.verification-receipt",
  run: "walletwall.integrity.conformance-run",
  vectors: "walletwall.integrity.conformance-vectors",
} as const;

/** L1 domain registry (section 8). Only these two tags are active; the others are reserved and never used. */
export const TAGS = {
  manifest: "walletwall.integrity/0.1/manifest",
  receipt: "walletwall.integrity/0.1/verification-receipt",
} as const;
export const RESERVED_TAGS = [
  "walletwall.integrity/0.1/merkle-leaf",
  "walletwall.integrity/0.1/merkle-node",
  "walletwall.integrity/0.1/statement",
] as const;
export type RegistryTag = (typeof TAGS)[keyof typeof TAGS];

export const MANIFEST_KINDS = ["RELEASE", "EVIDENCE_PACKAGE", "DATASET_EXPORT", "PUBLICATION", "ASSURANCE_ARTIFACT"] as const;

export const SEVERITIES = ["INTERRUPTION", "INPUT_UNAVAILABLE", "REFUSAL", "INVALIDATING", "DEFINITIVE", "INDETERMINATE", "NOTICE"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const REASONS = [
  "PERMISSION", "BUSY", "IO", "PLATFORM_PATH_LIMIT", "VANISHED", "CHANGED", "DIRECTORY_UNREADABLE", "NOT_A_DIRECTORY",
  "DIRECTORY", "LINK", "OTHER", "DEVICE_BOUNDARY", "PATH_COMPONENT", "IDENTITY_UNAVAILABLE", "LIMIT", "DECLARED_SIZE",
  "REPLACED", "BYTES_READ", "MODIFIED", "DECLARED_PATH", "EXCLUDED_PATH", "ENTRIES", "DEPTH", "ENTRY_PATH_LENGTH",
  "SCOPE_PATH_BYTES", "EMPTY_SEGMENT", "DOT_SEGMENT", "TRAILING_DOT", "LEADING_HYPHEN", "CHARACTER", "SEGMENT_TOO_LONG",
  "TOO_MANY_SEGMENTS", "PATH_TOO_LONG", "RESERVED_NAME", "LINE_COUNT", "CARRIAGE_RETURN", "ESCAPED_NAME", "DIGEST_LENGTH",
  "DIGEST_CHARACTER", "SEPARATOR", "NAME_EMPTY", "NAME_CHARACTER",
] as const;
export type Reason = (typeof REASONS)[number];

/** The reasons an operating-system access can fail with (AX-2, S4). */
export type AccessReason = "PERMISSION" | "BUSY" | "IO" | "PLATFORM_PATH_LIMIT" | "VANISHED";
export type PathReason = "EMPTY_SEGMENT" | "DOT_SEGMENT" | "TRAILING_DOT" | "LEADING_HYPHEN" | "CHARACTER" | "SEGMENT_TOO_LONG" | "TOO_MANY_SEGMENTS" | "PATH_TOO_LONG" | "RESERVED_NAME";

export const ROLES = ["SCOPE_ROOT", "MANIFEST", "EXPECTATION_FILE", "EXPECTATION_ARGUMENT", "TARGET", "VECTOR_FILE"] as const;
export type Role = (typeof ROLES)[number];
export type InputRole = "SCOPE_ROOT" | "MANIFEST" | "EXPECTATION_FILE" | "TARGET" | "VECTOR_FILE";

export type Scope = "RUN" | "ENTRY";

/** The finding vocabulary in sort order (section 15.4). `scope` FP marks the two codes that are RUN with role TARGET in FINGERPRINT. */
export const FINDINGS = [
  ["ABORTED", "INTERRUPTION", "RUN"],
  ["INPUT_NOT_FOUND", "INPUT_UNAVAILABLE", "RUN"],
  ["INPUT_UNREADABLE", "INPUT_UNAVAILABLE", "RUN"],
  ["INPUT_IS_LINK", "REFUSAL", "RUN"],
  ["INPUT_WRONG_TYPE", "REFUSAL", "RUN"],
  ["INPUT_IDENTITY_UNAVAILABLE", "REFUSAL", "RUN"],
  ["INPUT_CHANGED_DURING_READ", "REFUSAL", "RUN"],
  ["MANIFEST_TOO_LARGE", "REFUSAL", "RUN"],
  ["EXPECTATION_TOO_LARGE", "REFUSAL", "RUN"],
  ["TARGET_TOO_LARGE", "REFUSAL", "RUN"],
  ["VECTOR_FILE_TOO_LARGE", "REFUSAL", "RUN"],
  ["VECTOR_FILE_PIN_MISMATCH", "REFUSAL", "RUN"],
  ["BOM_NOT_ALLOWED", "REFUSAL", "RUN"],
  ["INVALID_UTF8", "REFUSAL", "RUN"],
  ["JSON_SYNTAX", "REFUSAL", "RUN"],
  ["DUPLICATE_MEMBER", "REFUSAL", "RUN"],
  ["NESTING_TOO_DEEP", "REFUSAL", "RUN"],
  ["LONE_SURROGATE", "REFUSAL", "RUN"],
  ["VECTOR_FILE_MALFORMED", "REFUSAL", "RUN"],
  ["NOT_AN_OBJECT", "REFUSAL", "RUN"],
  ["WRONG_TYPE", "REFUSAL", "RUN"],
  ["UNSUPPORTED_VERSION", "REFUSAL", "RUN"],
  ["UNKNOWN_MEMBER", "REFUSAL", "RUN"],
  ["MISSING_MEMBER", "REFUSAL", "RUN"],
  ["NUMBER_NOT_ALLOWED", "REFUSAL", "RUN"],
  ["WRONG_JSON_TYPE", "REFUSAL", "RUN"],
  ["FILES_EMPTY", "REFUSAL", "RUN"],
  ["TOO_MANY_FILES", "REFUSAL", "RUN"],
  ["SIDECARS_EMPTY", "REFUSAL", "RUN"],
  ["TOO_MANY_SIDECARS", "REFUSAL", "RUN"],
  ["INVALID_KIND", "REFUSAL", "RUN"],
  ["INVALID_ID", "REFUSAL", "RUN"],
  ["INVALID_PATH", "REFUSAL", "RUN"],
  ["INVALID_DECIMAL", "REFUSAL", "RUN"],
  ["DECIMAL_OUT_OF_RANGE", "REFUSAL", "RUN"],
  ["INVALID_HEX", "REFUSAL", "RUN"],
  ["NOT_SORTED", "REFUSAL", "RUN"],
  ["DUPLICATE_PATH", "REFUSAL", "RUN"],
  ["CASE_FOLD_COLLISION", "REFUSAL", "RUN"],
  ["PATH_PREFIX_CONFLICT", "REFUSAL", "RUN"],
  ["SELF_PATH_CONFLICT", "REFUSAL", "RUN"],
  ["SIDECAR_CONFLICT", "REFUSAL", "RUN"],
  ["EXPECTATION_MALFORMED", "REFUSAL", "RUN"],
  ["EXPECTATION_NAME_MISMATCH", "REFUSAL", "RUN"],
  ["TOTAL_LIMIT_EXCEEDED", "REFUSAL", "RUN"],
  ["SCOPE_TOO_LARGE", "REFUSAL", "RUN"],
  ["IDENTITY_UNAVAILABLE", "REFUSAL", "ENTRY"],
  ["SCOPE_ROOT_CHANGED", "INVALIDATING", "RUN"],
  ["EXPECTATION_MISMATCH", "DEFINITIVE", "RUN"],
  ["MISSING", "DEFINITIVE", "ENTRY"],
  ["NOT_REGULAR_FILE", "DEFINITIVE", "ENTRY"],
  ["SIZE_MISMATCH", "DEFINITIVE", "ENTRY"],
  ["CONTENT_MISMATCH", "DEFINITIVE", "ENTRY"],
  ["COMPATIBILITY_DIGEST_MISMATCH", "DEFINITIVE", "ENTRY"],
  ["ALIASED_PHYSICAL_FILE", "DEFINITIVE", "ENTRY"],
  ["EXTRA_FILE", "DEFINITIVE", "ENTRY"],
  ["EXTRA_NON_REGULAR", "DEFINITIVE", "ENTRY"],
  ["EXCLUDED_PATH_NOT_REGULAR", "DEFINITIVE", "ENTRY"],
  ["SELF_PATH_CONTENT_DIFFERS", "DEFINITIVE", "ENTRY"],
  ["UNREADABLE", "INDETERMINATE", "ENTRY"],
  ["REFUSED_BY_LIMIT", "INDETERMINATE", "ENTRY"],
  ["CHANGED_DURING_VERIFICATION", "INDETERMINATE", "FP"],
  ["NOT_CHECKED", "INDETERMINATE", "ENTRY"],
  ["SCOPE_DIRECTORY_UNREADABLE", "INDETERMINATE", "ENTRY"],
  ["EXCLUDED_PATH_UNREADABLE", "INDETERMINATE", "ENTRY"],
  ["EXCLUDED_SELF", "NOTICE", "ENTRY"],
  ["EXCLUDED_SIDECAR", "NOTICE", "ENTRY"],
  ["SELF_PATH_ABSENT", "NOTICE", "ENTRY"],
  ["SIDECAR_ABSENT", "NOTICE", "ENTRY"],
  ["HARD_LINK_PRESENT", "NOTICE", "FP"],
  ["EMPTY_DIRECTORY", "NOTICE", "ENTRY"],
] as const satisfies readonly (readonly [string, Severity, "RUN" | "ENTRY" | "FP"])[];
export type FindingCode = (typeof FINDINGS)[number][0];

const FINDING_INDEX = new Map<string, number>(FINDINGS.map(([code], i) => [code, i]));
const REASON_INDEX = new Map<string, number>(REASONS.map((r, i) => [r, i]));
const ROLE_INDEX = new Map<string, number>(ROLES.map((r, i) => [r, i]));
const SEVERITY_INDEX = new Map<string, number>(SEVERITIES.map((s, i) => [s, i]));

export function findingOrder(code: FindingCode): number {
  return FINDING_INDEX.get(code) as number;
}
export function reasonOrder(reason: Reason): number {
  return REASON_INDEX.get(reason) as number;
}
export function roleOrder(role: Role): number {
  return ROLE_INDEX.get(role) as number;
}
export function severityRank(severity: Severity): number {
  return SEVERITY_INDEX.get(severity) as number;
}
export function severityOf(code: FindingCode): Severity {
  return (FINDINGS[findingOrder(code)] as (typeof FINDINGS)[number])[1];
}
export function isFindingCode(code: string): code is FindingCode {
  return FINDING_INDEX.has(code);
}
export function isReason(reason: string): reason is Reason {
  return REASON_INDEX.has(reason);
}

export const OUTCOMES = ["SUCCESS", "NEGATIVE", "INDETERMINATE", "REFUSED", "NO_INPUT", "INTERRUPTED"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export type ScopeStatus = "NOT_EVALUATED" | "PARTIAL" | "FULL";
export type Source = "NONE" | "ARGUMENT" | "SUMS_FILE";
export type Comparison = "MATCH" | "MISMATCH" | "NOT_COMPARED";
export type Admission = "ADMITTED" | "REFUSED" | "NOT_READ";
export type ReceiptStatus = "NOT_REQUESTED" | "NOT_ELIGIBLE" | "WRITTEN" | "FAILED";
export type ManifestClass = "C0" | "C1" | "C2" | "C3" | "C3a" | "C4" | "C5" | "C6" | "C7" | "C8" | "C9";
export type ExpectationClass = "E0" | "E1" | "E2" | "E3" | "E4";

export const PRIMARY_STATUSES = [
  "MATCHED", "CONTENT_MISMATCH", "COMPATIBILITY_DIGEST_MISMATCH", "SIZE_MISMATCH", "MISSING", "NOT_REGULAR_FILE",
  "UNREADABLE", "REFUSED_BY_LIMIT", "CHANGED_DURING_VERIFICATION", "NOT_CHECKED",
] as const;
export type PrimaryStatus = (typeof PRIMARY_STATUSES)[number];

/** The count member named by each primary status (CT-2). */
export const STATUS_COUNT: Readonly<Record<PrimaryStatus, string>> = {
  MATCHED: "matched",
  CONTENT_MISMATCH: "contentMismatch",
  COMPATIBILITY_DIGEST_MISMATCH: "compatibilityMismatch",
  SIZE_MISMATCH: "sizeMismatch",
  MISSING: "missing",
  NOT_REGULAR_FILE: "notRegular",
  UNREADABLE: "unreadable",
  REFUSED_BY_LIMIT: "refusedByLimit",
  CHANGED_DURING_VERIFICATION: "changedDuringVerification",
  NOT_CHECKED: "notChecked",
};

export type FingerprintStatus = "MATCH" | "NOT_COMPARED" | "MISMATCH" | "MISSING" | "UNREADABLE" | "REFUSED" | "CHANGED_DURING_VERIFICATION" | "NOT_EVALUATED" | "NOT_CHECKED";

export const LIMITATIONS = [
  "NO_SIGNATURE", "SELF_REPORTED_BUILD", "EXPECTATION_SOURCE_NOT_AUTHENTICATED", "NO_EXTERNAL_COMMITMENT", "NOT_RACE_FREE",
  "DEFAULT_STREAM_ONLY", "TIME_NOT_AUTHENTICATED",
] as const;
export type Limitation = (typeof LIMITATIONS)[number];

/** AS-2: what a run can establish, in registry order. `perFile` marks the one per-file statement (AS-8). */
export const ESTABLISHES = [
  ["E_DIGEST", false, "The reported SHA-512 digest was computed over the bytes read from the file's default data stream during this run."],
  ["E_FILE_MATCHES_EXPECTED", false, "The digest equals the expected value supplied for this run. Assuming SHA-512 is collision resistant, the bytes read are the bytes from which that value was computed."],
  ["E_FILE_DIFFERS_FROM_EXPECTED", false, "The digest does not equal the expected value supplied for this run: the bytes read are not the bytes from which that value was computed, or that value was not computed as the SHA-512 digest of a file's bytes."],
  ["E_NO_DIGEST", false, "No digest is reported, for the reason reported, and nothing about the file's content was established."],
  ["E_MANIFEST_IDENTITY", false, "The manifest text was admitted under WWIP 0.1, and the reported identity is its SHA-512 identity."],
  ["E_MANIFEST_MATCHES_EXPECTED", false, "The manifest identity equals the expected value supplied for this run. Assuming SHA-512 is collision resistant, this is the manifest from which that value was computed."],
  ["E_MANIFEST_DIFFERS_FROM_EXPECTED", false, "The manifest identity does not equal the expected value supplied for this run, so the scope was not evaluated against this manifest."],
  ["E_SCOPE_MATCHES_MANIFEST", false, "Every file the manifest declares was found at exactly its declared path in the scope, read, and found to have its declared size and SHA-512 digest, and its declared SHA-256 value where one is declared; apart from directories and the declared exclusions, the scope held no other entry."],
  ["E_FILE_COUNTS", false, "Each declared file has exactly one status, and the coverage counts give the number of declared files with each status; every file counted as matched was read and found to have its declared size and SHA-512 digest, and its declared SHA-256 value where one is declared."],
  ["E_FILE_STATUSES", true, "The files list gives each declared file's status; a file listed as MATCHED was read and found to have its declared size and SHA-512 digest, and its declared SHA-256 value where one is declared."],
  ["E_DISCREPANCY", false, "At least one definitive difference between the scope and the manifest was observed; the coverage counts give the number of each kind."],
  ["E_STOPPED", false, "The run stopped before the content of any declared file was evaluated, for the reason reported."],
  ["E_INTERRUPTED", false, "The run was interrupted before it finished. Each check that completed before the interruption keeps the status it reached, whether definitive or indeterminate. Checks that did not complete are reported as not checked: they were not attempted, or they were abandoned when the interruption arrived and any bytes they had read were discarded. Nothing about them was established."],
] as const;
export type EstablishId = (typeof ESTABLISHES)[number][0];

/** AS-2: what a run does not establish, in registry order. */
export const DOES_NOT_ESTABLISH = [
  ["N_AUTHENTICITY", "who produced or published the files, the manifest or any expected value (authenticity)"],
  ["N_PROVENANCE", "how, from what or by whom the content was produced (provenance)"],
  ["N_FRESHNESS", "that the content is current or is the latest version (freshness)"],
  ["N_FACTUAL_VALIDITY", "that the content is accurate, safe or fit for any purpose (factual validity)"],
  ["N_CERTIFICATION", "any independent audit, certification or endorsement"],
  ["N_TIME", "when the content was produced or checked (no authenticated time)"],
  ["N_EXPECTATION_SOURCE", "that the expected value came from a trustworthy source: a value obtained from the same place as the file or the manifest cannot show that either is genuine"],
  ["N_MANIFEST_ANCHOR", "that this manifest is the intended one: no expected manifest identity was supplied, so anyone able to change the files could also have changed the manifest to match them"],
  ["N_NOTHING_COMPARED", "that these bytes are any particular expected bytes: no expected value was supplied, so nothing was compared"],
  ["N_OUTSIDE_SCOPE", "anything about files or directories outside the declared scope"],
  ["N_SIDECAR_CONTENT", "the content of the declared sidecar files, which this manifest excludes from verification"],
  ["N_METADATA", "file metadata: permissions, ownership, timestamps, alternate data streams or extended attributes"],
  ["N_LATER_STATE", "that the files still hold these bytes: they were read once during this run, and the verification is not race-free"],
  ["N_MISMATCH_CAUSE", "which of the compared values is wrong, or why they differ"],
  ["N_UNRESOLVED", "anything about the declared files, exclusions or directories whose checks did not complete or did not reach a result"],
  ["N_INPUT_CONTENT", "anything about the content of inputs that were not evaluated"],
] as const;
export type NotEstablishId = (typeof DOES_NOT_ESTABLISH)[number][0];

export const CASES = [
  "FP_MATCH", "FP_MISMATCH", "FP_DIGEST_ONLY", "FP_NO_DIGEST", "FP_INTERRUPTED", "CM_COMPLETE_EXPECTED",
  "CM_COMPLETE_UNANCHORED", "CM_MANIFEST_MISMATCH", "CM_DISCREPANCY", "CM_INDETERMINATE", "CM_NOT_EVALUATED", "CM_INTERRUPTED",
] as const;
export type AssuranceCase = (typeof CASES)[number];

export const RECEIPT_STATEMENT = "This receipt is an unsigned report by the software named in it, made on the device that ran it. It is not an independent certification.";

/** LM-1, as exact integers (LM-2). The member order is the table order. */
export const LIMITS = {
  manifestTextBytes: 8388608n,
  expectationFileBytes: 4096n,
  nestingDepth: 3n,
  filesMax: 10000n,
  sidecarsMax: 8n,
  pathBytes: 240n,
  pathSegments: 16n,
  segmentBytes: 64n,
  fileBytes: 4294967296n,
  totalBytes: 68719476736n,
  scopeEntries: 100000n,
  scopeDepth: 64n,
  entryPathBytes: 4096n,
  scopePathBytes: 33554432n,
  hashChunkBytes: 1048576n,
} as const;
export type Limits = { readonly [K in keyof typeof LIMITS]: bigint };

/** Conformance-run limits (section 15.3). */
export const RUN_LIMITS = { vectorFileBytes: 33554432n, vectorNestingDepth: 16n, hashChunkBytes: 1048576n } as const;

export const DEC_U64_MAX = 18446744073709551615n;
