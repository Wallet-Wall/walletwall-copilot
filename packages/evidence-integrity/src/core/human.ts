/**
 * Human-readable output (AS-6, OC-1, OC-2): the exact registry texts in registry order, "Authenticity: not
 * established", the coverage line, and no summary word or mark of the kind AS-5 prohibits. Pure text from data.
 */

import type { ResultObject, RunObject } from "./objects.ts";
import { DOES_NOT_ESTABLISH, ESTABLISHES } from "./vocabulary.ts";

const ESTABLISH_TEXT = new Map<string, string>(ESTABLISHES.map(([id, , text]) => [id, text]));
const NOT_TEXT = new Map<string, string>(DOES_NOT_ESTABLISH.map(([id, text]) => [id, text]));

export const DESIGNATION = "Experimental, pre-release and unaudited: WWIP 0.1 and this verifier are an open-source incubation, not a stable or supported release; no independent professional cryptographic review has taken place.";

export function versionText(name: string, version: string): string {
  return `${name} ${version} (WWIP 0.1 offline verifier)\n${DESIGNATION}\n`;
}

export function helpText(name: string): string {
  return [
    `${name}: offline verifier for the WalletWall Integrity Profile (WWIP) 0.1.`,
    DESIGNATION,
    "",
    "Usage:",
    `  ${name} fingerprint <file> [--expect-sha512 <hex> | --expect-sums <file>] [--json] [--receipt <path> [--receipt-time]]`,
    `  ${name} check --manifest <file> --root <dir> [--expect-manifest <hex> | --expect-sums <file>] [--json]`,
    "        [--receipt <path> [--receipt-files] [--receipt-time]]",
    `  ${name} vectors [--json]`,
    `  ${name} --help | --version`,
    "",
    "What a run establishes is printed with every result, together with what it does not establish. A digest match",
    "establishes integrity relative to the expected value only: never authenticity, provenance, freshness or factual",
    "validity. Without --expect-manifest (or --expect-sums), `check` compares the scope with the manifest it was given,",
    "and anyone able to change the files could also have changed that manifest: supply the expected manifest identity",
    "from an independent channel.",
    "",
    "Verification is not race-free: changes made while it runs may go undetected. Only the default data stream is read.",
    "A scope on a network file system, or cloud-file placeholders, can make the operating system fetch content over the",
    "network while the verifier reads it; the verifier itself opens no network connection. Receipts are unsigned",
    "reports, written only on request, outside the scope; a partial file left after a failed write is not a receipt.",
    "",
    "Exit codes: 0 success, 1 negative, 3 indeterminate, 2 refused, 66 no input, 64 usage, 70 internal error,",
    "73 output failed, 130 interrupted. Specification: spec/INTEGRITY_PROFILE.md.",
    "",
  ].join("\n");
}

const kv = (o: Record<string, string> | null): string => (o === null ? "null" : Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", "));

/** The `sha512sum` line for a name it would print unescaped, or null. */
export function sumsLine(digest: string, name: string): string | null {
  return /^[\x20-\x5b\x5d-\x7e]+$/.test(name) ? `${digest}  ${name}` : null;
}

export function renderResult(r: ResultObject, targetName: string | null): string {
  const lines: string[] = [`Operation: ${r.operation}`, `Outcome: ${r.outcome}`];
  if (r.coverage !== null) lines.push(`Coverage: scope ${r.coverage.scope}, complete ${String(r.coverage.complete)}`);
  const expectation = `Expectation: ${r.expectation.source}, comparison ${r.expectation.comparison}`;
  lines.push(r.expectation.source === "NONE" ? expectation : `${expectation}. Not established: ${NOT_TEXT.get("N_EXPECTATION_SOURCE")!}.`);
  lines.push("Authenticity: not established");
  lines.push("Establishes:");
  for (const id of r.assurance.establishes) lines.push(`  - ${ESTABLISH_TEXT.get(id)!}`);
  lines.push("This run does not establish:");
  for (const id of r.assurance.doesNotEstablish) lines.push(`  - ${NOT_TEXT.get(id)!}`);
  if (r.fingerprint !== null) {
    lines.push(`Status: ${r.fingerprint.status}${r.fingerprint.reason === null ? "" : ` (${r.fingerprint.reason})`}`);
    if (r.fingerprint.descriptor !== null) {
      lines.push(`SHA-512: ${r.fingerprint.descriptor.digest}`);
      const line = targetName === null ? null : sumsLine(r.fingerprint.descriptor.digest, targetName);
      if (line !== null) lines.push(`sha512sum form: ${line}`);
    }
  }
  if (r.manifest !== null) lines.push(`Manifest: ${r.manifest.admission}${r.manifest.identity === null ? "" : `, identity ${r.manifest.identity.digest}`}`);
  if (r.coverage !== null && r.coverage.counts !== null) lines.push(`Counts: ${kv(r.coverage.counts)}`, `Exclusions: ${kv(r.coverage.exclusions)}`);
  if (r.findings.length > 0) {
    lines.push("Findings:");
    for (const f of r.findings) lines.push(`  ${f.code} ${f.severity}${f.path === null ? "" : ` ${f.path}`}${f.reason === null ? "" : ` ${f.reason}`}${f.role === null ? "" : ` (${f.role})`}`);
  }
  lines.push(`Limitations: ${r.limitations.join(", ")}`);
  lines.push(`Receipt: ${r.receipt.status}${r.receipt.identity === null ? "" : `, identity ${r.receipt.identity.digest}`}`);
  return `${lines.join("\n")}\n`;
}

export function renderRun(r: RunObject): string {
  const lines = [
    "Operation: CONFORMANCE_RUN",
    `Outcome: ${r.outcome}`,
    `Vectors: ${r.counts === null ? "not evaluated" : kv(r.counts)}`,
    `Failures: ${r.failures.length === 0 ? "none" : r.failures.join(", ")}`,
    `Vector file SHA-512: ${r.vectorFile.descriptor === null ? "not read" : r.vectorFile.descriptor.digest}`,
  ];
  for (const f of r.findings) lines.push(`Finding: ${f.code} ${f.severity}${f.role === null ? "" : ` (${f.role})`}`);
  lines.push(`Limitations: ${r.limitations.join(", ")}`);
  return `${lines.join("\n")}\n`;
}
