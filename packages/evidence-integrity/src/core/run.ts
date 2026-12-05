/**
 * The run procedures of the three commands (LC-1, LC-2, LC-5), written as generators: they yield every file-system and
 * identity request as data (`Effect`) and receive observations as data, so the core takes no function from its callers
 * (DL-2) and an interruption is just an observation. The caller answers an interruptible effect with INTERRUPTED once an
 * interrupt was requested; effects after EVALUATION are not interruptible, so a later request is deferred (LC-5 b).
 * Pure: no I/O, no clock, no randomness.
 */

import type { Expectation, UsageCode } from "./cli.ts";
import { classify, afterObservation, decide, decideSidecar, emptyTally, indexScope, planSelf, preOpen, refusedByLimit, selfAfterRead, tallyDecided, type Decision } from "./evaluation.ts";
import { admitArgumentValue, admitSumsBytes, type ExpectationError, type Platform } from "./expectation.ts";
import { admitManifestBytes, type AdmittedManifest } from "./manifest.ts";
import {
  assembleCheck, assembleFingerprint, assembleRun, buildReceipt, finding, l1Descriptor, withReceipt,
  type ExpectationPart, type ExclusionTally, type Finding, type ManifestPart, type ResultObject, type RunObject, type VerifierInfo,
} from "./objects.ts";
import type {
  Effect, EnumerationResult, IdentityObservation, InputRead, Observation, OutsideScopeCheck, ReceiptPathInspection, ReceiptWrite,
  RootAcquisition, RootRef, RootStability, SealObservation, SelfRead, FileObservation, TargetObservation, Stage,
} from "./observations.ts";
import { receiptEligible } from "./outcome.ts";
import { pathRef } from "./pathref.ts";
import { evaluateVectorFile, type VectorVerdict } from "./vectors.ts";
import { LIMITS, RUN_LIMITS, TAGS, type FindingCode, type FingerprintStatus, type Reason } from "./vocabulary.ts";

export type RunOutcome =
  | { readonly kind: "USAGE"; readonly code: UsageCode }
  | { readonly kind: "RESULT"; readonly result: ResultObject; readonly receiptWriteFailed: boolean; readonly receiptCleanupFailed: boolean }
  | { readonly kind: "RUN"; readonly run: RunObject };

export type RunGenerator = Generator<Effect, RunOutcome, Observation>;

/** Yield one effect and receive its observation. */
export function* ask<T extends Observation>(effect: Effect): Generator<Effect, T, Observation> {
  const observation: Observation = yield effect;
  return observation as T;
}

const fx = (stage: Stage, interruptible: boolean) => ({ stage, interruptible });

/** Map an auxiliary-read failure (AX-2 to AX-7) to its finding code for a role (the C0, C1, E0, E1, V0, V1 codes). */
function inputFailureCode(read: Extract<InputRead, { kind: "FAILED" }>, tooLarge: FindingCode): FindingCode {
  return read.code === "TOO_LARGE" ? tooLarge : read.code;
}

interface ReceiptRequest {
  readonly path: string;
  readonly files: boolean;
  readonly time: boolean;
}

function* preflight(receipt: ReceiptRequest | null): Generator<Effect, "OK" | "INTERRUPTED" | UsageCode, Observation> {
  if (receipt === null) return "OK";
  const ins = yield* ask<ReceiptPathInspection>({ op: "INSPECT_RECEIPT_PATH", layer: "fs", path: receipt.path, ...fx("OUTPUT_PREFLIGHT", true) });
  if (ins.kind === "INTERRUPTED") return "INTERRUPTED";
  if (ins.exists) return "OUTPUT_EXISTS";
  if (!ins.parentIsDirectory) return "OUTPUT_PARENT_INVALID";
  return "OK";
}

/** Acquire and admit the expectation (EP-3, EP-4, EP-5; classes E0 to E4). */
function* acquireExpectation(
  exp: Expectation, nameArgument: string, platform: Platform,
): Generator<Effect, { kind: "OK"; digest: string | null } | { kind: "ERROR"; error: ExpectationError; role: "EXPECTATION_FILE" | "EXPECTATION_ARGUMENT" } | { kind: "INTERRUPTED" }, Observation> {
  if (exp.source === "NONE") return { kind: "OK", digest: null };
  if (exp.source === "ARGUMENT") {
    const a = admitArgumentValue(exp.value);
    return a.ok ? { kind: "OK", digest: a.digest } : { kind: "ERROR", error: a.error, role: "EXPECTATION_ARGUMENT" };
  }
  const read = yield* ask<InputRead>({ op: "READ_INPUT", layer: "fs", role: "EXPECTATION_FILE", path: exp.path, limit: LIMITS.expectationFileBytes, ...fx("ACQUISITION", true) });
  if (read.kind === "INTERRUPTED") return { kind: "INTERRUPTED" };
  if (read.kind === "FAILED") {
    const code = inputFailureCode(read, "EXPECTATION_TOO_LARGE");
    return { kind: "ERROR", error: { class: code === "EXPECTATION_TOO_LARGE" ? "E1" : "E0", code, reason: read.reason }, role: "EXPECTATION_FILE" };
  }
  const s = admitSumsBytes(read.bytes, nameArgument, platform);
  return s.ok ? { kind: "OK", digest: s.digest } : { kind: "ERROR", error: s.error, role: "EXPECTATION_FILE" };
}

function* writeReceipt(result: ResultObject, receipt: ReceiptRequest, checkedAt: string | null, declaresSidecars: boolean): Generator<Effect, RunOutcome, Observation> {
  const object = buildReceipt(result, { files: receipt.files, checkedAt: receipt.time ? checkedAt : null, declaresSidecars });
  const sealed = yield* ask<SealObservation>({ op: "SEAL_RECEIPT", layer: "identity", receipt: object, ...fx("RECEIPT", false) });
  const written = yield* ask<ReceiptWrite>({ op: "WRITE_RECEIPT", layer: "fs", path: receipt.path, bytes: sealed.bytes, ...fx("RECEIPT", false) });
  if (written.kind === "WRITTEN") return { kind: "RESULT", result: withReceipt(result, "WRITTEN", sealed.digest), receiptWriteFailed: false, receiptCleanupFailed: false };
  return { kind: "RESULT", result: withReceipt(result, "FAILED", null), receiptWriteFailed: true, receiptCleanupFailed: written.created && !written.removed };
}

export interface CheckParams {
  readonly manifestPath: string;
  readonly rootPath: string;
  readonly expectation: Expectation;
  readonly receipt: ReceiptRequest | null;
  readonly verifier: VerifierInfo;
  readonly platform: Platform;
  /** The device clock reading for `--receipt-time` (UtcSeconds), supplied by the caller; never read here. */
  readonly checkedAt: string | null;
}

/** `check` (CHECK_MANIFEST): stages ARGUMENTS were done by the caller; this runs OUTPUT_PREFLIGHT to RECEIPT. */
export function* checkRun(p: CheckParams): RunGenerator {
  const findings: Finding[] = [];
  let manifestPart: ManifestPart = { admission: "NOT_READ", error: null, identity: null };
  let expectationPart: ExpectationPart = { source: p.expectation.source, comparison: "NOT_COMPARED", error: null };
  let manifest: AdmittedManifest | null = null;
  let evaluationStarted = false;
  const decisions: (Decision | undefined)[] = [];
  let tally: ExclusionTally | null = null;
  let index: ReturnType<typeof indexScope> | null = null;

  const assemble = (): ResultObject => {
    const decided = evaluationStarted && manifest !== null
      ? manifest.files.map((f, i) => decisions[i] ?? decide(f, "NOT_CHECKED", null))
      : null;
    return assembleCheck({
      verifier: p.verifier, manifest: manifestPart, expectation: expectationPart, evaluationStarted,
      files: decided === null ? null : decided.map((d) => d.row),
      exclusions: tally,
      findings: [...findings, ...(decided === null ? [] : decided.flatMap((d) => d.findings))],
      declaresSidecars: manifest?.declaresSidecars ?? false,
      receiptRequested: p.receipt !== null,
    });
  };
  const stopped = (): RunOutcome => ({ kind: "RESULT", result: assemble(), receiptWriteFailed: false, receiptCleanupFailed: false });
  const aborted = (): RunOutcome => {
    findings.push(finding("ABORTED"));
    if (evaluationStarted && index !== null && manifest !== null) findings.push(...classify(index, manifest));
    return stopped();
  };

  // OUTPUT_PREFLIGHT (AX-13 a to c).
  const pre = yield* preflight(p.receipt);
  if (pre === "INTERRUPTED") return aborted();
  if (pre !== "OK") return { kind: "USAGE", code: pre };

  // ACQUISITION: the root (FB-1, FB-2).
  const acq = yield* ask<RootAcquisition>({ op: "ACQUIRE_ROOT", layer: "fs", path: p.rootPath, ...fx("ACQUISITION", true) });
  if (acq.kind === "INTERRUPTED") return aborted();
  if (acq.kind === "FAILED") {
    findings.push(finding(acq.code, null, acq.reason, "SCOPE_ROOT"));
    return stopped();
  }
  const root: RootRef = acq.root;
  // The receipt inside-scope test (AX-13 d).
  if (p.receipt !== null) {
    const out = yield* ask<OutsideScopeCheck>({ op: "RECEIPT_OUTSIDE_SCOPE", layer: "fs", path: p.receipt.path, root, ...fx("ACQUISITION", true) });
    if (out.kind === "INTERRUPTED") return aborted();
    if (!out.outside) return { kind: "USAGE", code: "OUTPUT_INSIDE_SCOPE" };
  }
  // The manifest (section 9.2).
  const read = yield* ask<InputRead>({ op: "READ_INPUT", layer: "fs", role: "MANIFEST", path: p.manifestPath, limit: LIMITS.manifestTextBytes, ...fx("ACQUISITION", true) });
  if (read.kind === "INTERRUPTED") return aborted();
  if (read.kind === "FAILED") {
    const code = inputFailureCode(read, "MANIFEST_TOO_LARGE");
    manifestPart = { admission: "REFUSED", error: { class: code === "MANIFEST_TOO_LARGE" ? "C1" : "C0", code, reason: read.reason, pointer: null }, identity: null };
    findings.push(finding(code, null, read.reason, "MANIFEST"));
    return stopped();
  }
  const admission = admitManifestBytes(read.bytes);
  if (!admission.ok) {
    manifestPart = { admission: "REFUSED", error: admission.error, identity: null };
    findings.push(finding(admission.error.code, null, admission.error.reason, "MANIFEST"));
    return stopped();
  }
  manifest = admission.manifest;
  const manifestBytes = read.bytes;
  const id = yield* ask<IdentityObservation>({ op: "IDENTITY", layer: "identity", tag: TAGS.manifest, value: manifest.value, ...fx("ACQUISITION", false) });
  if (id.kind === "INTERRUPTED") return aborted();
  manifestPart = { admission: "ADMITTED", error: null, identity: l1Descriptor(TAGS.manifest, id.digest) };
  // The expectation (EP-3 to EP-5), then COMPARISON (EP-6).
  const exp = yield* acquireExpectation(p.expectation, p.manifestPath, p.platform);
  if (exp.kind === "INTERRUPTED") return aborted();
  if (exp.kind === "ERROR") {
    expectationPart = { ...expectationPart, error: { class: exp.error.class, code: exp.error.code, reason: exp.error.reason } };
    findings.push(finding(exp.error.code, null, exp.error.reason, exp.role));
    return stopped();
  }
  if (exp.digest !== null) {
    const match = exp.digest === id.digest;
    expectationPart = { ...expectationPart, comparison: match ? "MATCH" : "MISMATCH" };
    if (!match) {
      findings.push(finding("EXPECTATION_MISMATCH", null, null, "MANIFEST"));
      return yield* finishWithReceipt(stopped());
    }
  }

  // PRECHECK: the exact total (CT-6), then S1 for each entry.
  let total = 0n;
  for (const f of manifest.files) total += f.bytes;
  if (total > LIMITS.totalBytes) {
    findings.push(finding("TOTAL_LIMIT_EXCEEDED"));
    return yield* finishWithReceipt(stopped());
  }
  manifest.files.forEach((f, i) => {
    if (refusedByLimit(f)) decisions[i] = decide(f, "REFUSED_BY_LIMIT", "DECLARED_SIZE");
  });

  // ENUMERATION and the first root-stability check (FB-3).
  const en = yield* ask<EnumerationResult>({ op: "ENUMERATE", layer: "fs", root, ...fx("ENUMERATION", true) });
  if (en.kind === "INTERRUPTED") return aborted();
  if (en.kind === "SCOPE_TOO_LARGE") {
    findings.push(finding("SCOPE_TOO_LARGE", null, en.reason));
    return yield* finishWithReceipt(stopped());
  }
  if (en.kind === "IDENTITY_UNAVAILABLE") {
    findings.push(finding("IDENTITY_UNAVAILABLE", pathRef(en.rel)));
    return yield* finishWithReceipt(stopped());
  }
  if (en.kind === "ROOT_UNREADABLE") {
    findings.push(finding("INPUT_UNREADABLE", null, en.reason, "SCOPE_ROOT"));
    return yield* finishWithReceipt(stopped());
  }
  const first = yield* ask<RootStability>({ op: "ROOT_STABLE", layer: "fs", path: p.rootPath, root, ...fx("ENUMERATION", true) });
  if (first.kind === "INTERRUPTED") return aborted();
  if (!first.stable) {
    findings.push(finding("SCOPE_ROOT_CHANGED"));
    return yield* finishWithReceipt(stopped());
  }

  // EVALUATION starts here (LC-1): from now on every declared file and exclusion is accounted for.
  evaluationStarted = true;
  index = indexScope(en);
  tally = emptyTally(manifest);
  if (manifest.selfPath !== null) {
    const plan = planSelf(index, manifest.selfPath, manifestBytes.length);
    if (plan.kind === "DECIDED") {
      findings.push(plan.finding);
      tallyDecided(tally, plan.tally);
    } else {
      const self = yield* ask<SelfRead>({ op: "READ_SELF", layer: "fs", root, entry: plan.entry, limit: LIMITS.manifestTextBytes, ...fx("EVALUATION", true) });
      if (self.kind === "INTERRUPTED") return aborted();
      const decided = selfAfterRead(manifest.selfPath, self, manifestBytes);
      findings.push(decided.finding);
      tallyDecided(tally, decided.tally);
    }
  }
  for (const s of manifest.sidecarPaths) {
    const decided = decideSidecar(index, s);
    findings.push(decided.finding);
    tallyDecided(tally, decided.tally);
  }
  for (let i = 0; i < manifest.files.length; i++) {
    if (decisions[i] !== undefined) continue;
    const entry = manifest.files[i]!;
    const plan = preOpen(index, entry);
    if ("decision" in plan) {
      decisions[i] = plan.decision;
      continue;
    }
    const obs = yield* ask<FileObservation>({ op: "OBSERVE_FILE", layer: "fs", root, entry: plan.open, declaredBytes: entry.bytes, sha256: entry.sha256 !== null, ...fx("EVALUATION", true) });
    if (obs.kind === "INTERRUPTED") return aborted();
    decisions[i] = afterObservation(entry, obs);
  }
  const second = yield* ask<RootStability>({ op: "ROOT_STABLE", layer: "fs", path: p.rootPath, root, ...fx("EVALUATION", true) });
  if (second.kind === "INTERRUPTED") return aborted();
  if (!second.stable) findings.push(finding("SCOPE_ROOT_CHANGED"));

  // CLASSIFICATION, ASSEMBLY, RECEIPT.
  findings.push(...classify(index, manifest));
  return yield* finishWithReceipt(stopped());

  function* finishWithReceipt(outcome: RunOutcome): Generator<Effect, RunOutcome, Observation> {
    if (outcome.kind !== "RESULT" || p.receipt === null) return outcome;
    if (!receiptEligible(outcome.result.outcome, outcome.result.manifest?.admission === "ADMITTED")) return outcome;
    return yield* writeReceipt(outcome.result, p.receipt, p.checkedAt, manifest?.declaresSidecars ?? false);
  }
}

export interface FingerprintParams {
  readonly target: string;
  readonly expectation: Expectation;
  readonly receipt: { readonly path: string; readonly time: boolean } | null;
  readonly verifier: VerifierInfo;
  readonly platform: Platform;
  readonly checkedAt: string | null;
}

/** `fingerprint` (FINGERPRINT, FP-1 to FP-4). */
export function* fingerprintRun(p: FingerprintParams): RunGenerator {
  const findings: Finding[] = [];
  let expectationPart: ExpectationPart = { source: p.expectation.source, comparison: "NOT_COMPARED", error: null };
  let status: FingerprintStatus = "NOT_EVALUATED";
  let reason: Reason | null = null;
  let digest: string | null = null;
  const receipt = p.receipt === null ? null : { path: p.receipt.path, files: false, time: p.receipt.time };
  const done = (): RunOutcome => ({
    kind: "RESULT",
    result: assembleFingerprint({ verifier: p.verifier, expectation: expectationPart, status, reason, digest, findings, receiptRequested: receipt !== null }),
    receiptWriteFailed: false,
    receiptCleanupFailed: false,
  });

  const pre = yield* preflight(receipt);
  if (pre === "INTERRUPTED") {
    findings.push(finding("ABORTED"));
    return done();
  }
  if (pre !== "OK") return { kind: "USAGE", code: pre };

  const exp = yield* acquireExpectation(p.expectation, p.target, p.platform);
  if (exp.kind === "INTERRUPTED") {
    findings.push(finding("ABORTED"));
    return done();
  }
  if (exp.kind === "ERROR") {
    expectationPart = { ...expectationPart, error: { class: exp.error.class, code: exp.error.code, reason: exp.error.reason } };
    findings.push(finding(exp.error.code, null, exp.error.reason, exp.role));
    return done();
  }

  // EVALUATION: the target (T1 to T9).
  const t = yield* ask<TargetObservation>({ op: "OBSERVE_TARGET", layer: "fs", path: p.target, ...fx("EVALUATION", true) });
  const target = (code: FindingCode, r: Reason | null = null): void => {
    findings.push(finding(code, null, r, "TARGET"));
  };
  if ("nlink" in t && t.nlink !== null && t.nlink > 1n) target("HARD_LINK_PRESENT");
  switch (t.kind) {
    case "INTERRUPTED":
      status = "NOT_CHECKED";
      findings.push(finding("ABORTED"));
      return done();
    case "NOT_FOUND":
      status = "MISSING";
      target("INPUT_NOT_FOUND");
      break;
    case "UNREADABLE":
      status = "UNREADABLE";
      reason = t.reason;
      target("INPUT_UNREADABLE", t.reason);
      break;
    case "LINK":
      status = "REFUSED";
      reason = "LINK";
      target("INPUT_IS_LINK");
      break;
    case "WRONG_TYPE":
      status = "REFUSED";
      reason = t.reason;
      target("INPUT_WRONG_TYPE", t.reason);
      break;
    case "IDENTITY_UNAVAILABLE":
      status = "REFUSED";
      reason = "IDENTITY_UNAVAILABLE";
      target("INPUT_IDENTITY_UNAVAILABLE");
      break;
    case "TOO_LARGE":
      status = "REFUSED";
      reason = "LIMIT";
      target("TARGET_TOO_LARGE");
      break;
    case "REPLACED":
    case "BYTES_READ":
    case "MODIFIED":
      status = "CHANGED_DURING_VERIFICATION";
      reason = t.kind;
      target("CHANGED_DURING_VERIFICATION", t.kind);
      break;
    case "READ":
      digest = t.sha512;
      if (exp.digest === null) status = "NOT_COMPARED";
      else if (exp.digest === t.sha512) {
        status = "MATCH";
        expectationPart = { ...expectationPart, comparison: "MATCH" };
      } else {
        status = "MISMATCH";
        expectationPart = { ...expectationPart, comparison: "MISMATCH" };
        target("EXPECTATION_MISMATCH");
      }
      break;
  }
  const outcome = done();
  if (outcome.kind !== "RESULT" || receipt === null || !receiptEligible(outcome.result.outcome, digest !== null)) return outcome;
  return yield* writeReceipt(outcome.result, receipt, p.checkedAt, false);
}

export interface VectorsParams {
  readonly vectorPath: string;
  /** The SHA-512 of the vector file built into the verifier (V2). */
  readonly pin: string;
  readonly verifier: VerifierInfo;
}

/** `vectors` (section 15.3). */
export function* vectorsRun(p: VectorsParams): RunGenerator {
  const findings: Finding[] = [];
  const done = (digest: string | null, verdicts: readonly VectorVerdict[] | null): RunOutcome => {
    const counts = verdicts === null ? null : {
      total: verdicts.length,
      passed: verdicts.filter((v) => v.verdict === "PASS").length,
      failed: verdicts.filter((v) => v.verdict === "FAIL").length,
    };
    const failures = verdicts === null ? [] : verdicts.filter((v) => v.verdict === "FAIL").map((v) => v.id);
    return { kind: "RUN", run: assembleRun({ verifier: p.verifier, vectorDigest: digest, counts, failures, findings }) };
  };
  const read = yield* ask<InputRead>({ op: "READ_INPUT", layer: "fs", role: "VECTOR_FILE", path: p.vectorPath, limit: RUN_LIMITS.vectorFileBytes, ...fx("ACQUISITION", true) });
  if (read.kind === "INTERRUPTED") {
    findings.push(finding("ABORTED"));
    return done(null, null);
  }
  if (read.kind === "FAILED") {
    findings.push(finding(inputFailureCode(read, "VECTOR_FILE_TOO_LARGE"), null, read.reason, "VECTOR_FILE"));
    return done(null, null);
  }
  const evaluation = yield* evaluateVectorFile(read.bytes, read.sha512, p.pin);
  if (evaluation.kind === "REFUSED") {
    findings.push(finding(evaluation.code, null, null, "VECTOR_FILE"));
    return done(read.sha512, null);
  }
  if (evaluation.interrupted) findings.push(finding("ABORTED"));
  return done(read.sha512, evaluation.verdicts);
}
