/**
 * The signer key-exposure classification, the report, and the closed command line of scripts/account-control.ts.
 *
 * The classification compares the number of signers for which the account state implies a signature on chain with
 * the number the rule requires. It has two values. THRESHOLD_MET_BY_INFERRED_EXPOSURE means the state implies it for
 * at least that many. Everything else is NOT_ESTABLISHED, whatever the reason: the state cannot show that a key has
 * not signed, so there is no favourable value, and an expectation the caller supplied and that did not hold is never
 * passed over. Every status is an inference from state; no signature is read and no key is seen. Pure.
 */

import { canonicalize } from "../../../mcp/src/canonical.ts";
import { address, decimal, hexData, quantity } from "./abi.ts";
import { accountPlan, type RpcRequest, type Subject } from "./plan.ts";
import { readStructure, secondPlan, type Refusal, type Structure, type StructureRead } from "./read.ts";
import {
  ASSUMPTION, DESIGNATION, DOES_NOT_ESTABLISH, EVIDENCE_CLASS, EXIT, KEY_RULE_CHAINS, REPORT_TYPE, REPORT_VERSION, TOOL,
  type Exposure, type Finality, type KeyStatus, type Limitation, type Pinning,
} from "./vocabulary.ts";

export interface Assessment {
  readonly classification: "SIGNER_KEY_EXPOSURE";
  readonly value: Exposure;
  /** Every status rests on account state; no signature is read. */
  readonly evidence: typeof EVIDENCE_CLASS;
  readonly assumption: typeof ASSUMPTION;
  /** `required` is null when no rule was read: a rule that was not read is never shown as zero. */
  readonly counts: Readonly<Record<"signers" | "inferredExposed" | "countZero" | "contractSigners" | "notInferred" | "notRead", string>> & { readonly required: string | null };
  readonly limitations: readonly Limitation[];
  readonly doesNotEstablish: readonly string[];
}

const PATH_LIMITATION = { MODULE: "MODULES_PRESENT", GUARD: "GUARD_PRESENT", MODULE_GUARD: "MODULE_GUARD_PRESENT", DELEGATE: "DELEGATE_PRESENT", FALLBACK_HANDLER: "FALLBACK_HANDLER_PRESENT" } as const;

export function assess(chainId: string, pinning: Pinning, finality: Finality, structure: Structure, expectationSupplied: boolean): Assessment {
  const limits = new Set<Limitation>(["TRANSPORT_FIDELITY_NOT_VERIFIED"]);
  // By number, a node whose chain reorganizes between or within the batches can answer from more than one block.
  if (pinning === "BLOCK_NUMBER") limits.add("STATE_READS_PINNED_BY_NUMBER");
  if (finality === "UNFINALIZED") limits.add("BLOCK_NOT_FINALIZED");
  if (finality === "UNKNOWN_FINALITY") limits.add("FINALITY_NOT_READ");
  if (!KEY_RULE_CHAINS.includes(chainId)) limits.add("KEY_RULE_NOT_DEFINED_FOR_CHAIN");
  if (structure.kind === "NOT_READ") limits.add("STRUCTURE_NOT_READ");
  if (structure.kind === "UNRECOGNIZED_CONTRACT") limits.add("CONTRACT_NOT_RECOGNIZED");

  const count = (status: KeyStatus): number => structure.signers.filter((s) => s.keyStatus === status).length;
  const exposed = count("EXPOSURE_INFERRED_FROM_STATE");
  const notObserved = count("TRANSACTION_COUNT_ZERO");
  const contractSigners = count("CONTRACT_SIGNER");
  const notRead = count("NOT_READ");
  if (notRead > 0) limits.add("SIGNER_NOT_READ");
  if (contractSigners > 0) limits.add("CONTRACT_SIGNER_NOT_READ");
  if (notObserved > 0) {
    limits.add("OTHER_CHAINS_NOT_EXAMINED");
    limits.add("SIGNATURES_INSIDE_OTHER_TRANSACTIONS_NOT_EXAMINED");
  }
  // A status read from an address without code presumes that a key controls the address at all.
  if (structure.signers.some((s) => s.code === "NONE" && (s.keyStatus === "EXPOSURE_INFERRED_FROM_STATE" || s.keyStatus === "TRANSACTION_COUNT_ZERO"))) limits.add("KEY_EXISTENCE_ASSUMED");
  for (const p of structure.otherPaths) {
    limits.add(PATH_LIMITATION[p.kind]);
    if (p.code === "NOT_READ") limits.add("CONTROL_PATH_NOT_READ");
  }
  if (structure.moduleList === "INCOMPLETE") limits.add("MODULE_LIST_INCOMPLETE");
  if (structure.moduleList === "NOT_READ") limits.add("MODULES_NOT_READ");
  if (structure.slotsNotRead.length > 0) limits.add("CONTROL_SLOT_NOT_READ");

  // An expectation the caller supplied holds only on a match; one that was never supplied is recorded as not compared.
  const comparison = structure.implementation?.comparison ?? (expectationSupplied ? "DIFFERENT" : "NOT_COMPARED");
  if (comparison === "NOT_COMPARED" && structure.adapter === "safe") limits.add("IMPLEMENTATION_NOT_COMPARED");
  if (comparison === "DIFFERENT" || comparison === "NOT_READ") limits.add("IMPLEMENTATION_DIFFERS_FROM_EXPECTED");
  const expectationUnmet = comparison === "DIFFERENT" || comparison === "NOT_READ";

  const required = structure.required === null ? null : Number(structure.required);
  const met = required !== null && structure.signers.length > 0 && exposed >= required && !expectationUnmet;
  return {
    classification: "SIGNER_KEY_EXPOSURE",
    value: met ? "THRESHOLD_MET_BY_INFERRED_EXPOSURE" : "NOT_ESTABLISHED",
    evidence: EVIDENCE_CLASS,
    assumption: ASSUMPTION,
    counts: {
      required: structure.required, signers: String(structure.signers.length), inferredExposed: String(exposed), countZero: String(notObserved),
      contractSigners: String(contractSigners), notInferred: String(count("NOT_INFERRED")), notRead: String(notRead),
    },
    limitations: [...limits].sort(),
    doesNotEstablish: [...DOES_NOT_ESTABLISH],
  };
}

export interface Report {
  readonly type: typeof REPORT_TYPE;
  readonly reportVersion: typeof REPORT_VERSION;
  readonly tool: typeof TOOL;
  readonly designation: string;
  readonly subject: { readonly chainId: string; readonly account: string; readonly block: StructureRead["block"]; readonly blockPinning: Pinning; readonly finality: Finality };
  readonly structure: Structure;
  readonly assessment: Assessment;
  readonly readings: StructureRead["readings"];
}

export function buildReport(subject: Subject, read: StructureRead, expectationSupplied: boolean): Report {
  const pinning: Pinning = subject.blockHash === null ? "BLOCK_NUMBER" : "BLOCK_HASH";
  return {
    type: REPORT_TYPE, reportVersion: REPORT_VERSION, tool: TOOL, designation: DESIGNATION,
    subject: { chainId: subject.chainId, account: subject.account, block: read.block, blockPinning: pinning, finality: read.finality },
    structure: read.structure,
    assessment: assess(subject.chainId, pinning, read.finality, read.structure, expectationSupplied),
    readings: read.readings,
  };
}

/** The report as text for a reader. The JSON form is the report; this is a rendering of it and adds nothing. */
export function renderReport(r: Report): string {
  const s = r.structure;
  const lines = [
    `account ${r.subject.account} on chain ${r.subject.chainId} at block ${r.subject.block.number} (${r.subject.finality}, state read by ${r.subject.blockPinning === "BLOCK_HASH" ? "block hash" : "block number"})`,
    `structure ${s.kind}${s.required === null ? "" : `, ${s.required} of ${s.signers.length} required`}`,
    ...s.signers.map((x) => `  signer ${x.address} ${x.keyStatus}${x.basis === null ? "" : ` (${x.basis})`}`),
    ...s.otherPaths.map((x) => `  other path ${x.kind} ${x.address}`),
    `${r.assessment.classification} ${r.assessment.value}: ${r.assessment.counts.inferredExposed} inferred from account state, ${r.assessment.counts.required === null ? "no rule read" : `${r.assessment.counts.required} required`}`,
    `evidence ${r.assessment.evidence}: no signature was read`,
    `limitations ${r.assessment.limitations.join(" ")}`,
    `does not establish ${r.assessment.doesNotEstablish.join(" ")}`,
    r.designation,
  ];
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------------------------
// The command line. Closed: an option outside the list, a repeated option or a missing value is a usage error.

export const USAGE = [
  "node scripts/account-control.ts plan --chain <id> --account <address> --block <number> [--block-hash <hash>] [--account-responses <file>]",
  "node scripts/account-control.ts assess --chain <id> --account <address> --block <number> [--block-hash <hash>] --account-responses <file> --signer-responses <file>",
  "                                      [--expect-singleton <address>] [--json]",
  "node scripts/account-control.ts --help | --version",
].join("\n");

export type Invocation =
  | { readonly kind: "help" } | { readonly kind: "version" }
  | { readonly kind: "usage"; readonly message: string }
  | { readonly kind: "plan"; readonly subject: Subject; readonly accountResponses: string | null }
  | { readonly kind: "assess"; readonly subject: Subject; readonly accountResponses: string; readonly signerResponses: string; readonly expectSingleton: string | null; readonly json: boolean };

const VALUE_OPTIONS = ["--chain", "--account", "--block", "--block-hash", "--account-responses", "--signer-responses", "--expect-singleton"] as const;

export function parseCommandLine(argv: readonly string[]): Invocation {
  const usage = (message: string): Invocation => ({ kind: "usage", message });
  if (argv.length === 1 && argv[0] === "--help") return { kind: "help" };
  if (argv.length === 1 && argv[0] === "--version") return { kind: "version" };
  const command = argv[0];
  if (command !== "plan" && command !== "assess") return usage("expected plan or assess");
  const values = new Map<string, string>();
  let json = false;
  for (let i = 1; i < argv.length; i++) {
    const option = argv[i]!;
    if (option === "--json" && command === "assess" && !json) {
      json = true;
      continue;
    }
    const value = argv[i + 1];
    if (!(VALUE_OPTIONS as readonly string[]).includes(option) || values.has(option) || value === undefined || value === "" || value.startsWith("--")) return usage(`unexpected ${option}`);
    values.set(option, value);
    i++;
  }
  const chain = decimal(values.get("--chain"));
  const account = address(values.get("--account"));
  const block = decimal(values.get("--block")) ?? quantity(values.get("--block"));
  const hashValue = values.get("--block-hash");
  const blockHash = hashValue === undefined ? null : hexData(hashValue);
  if (hashValue !== undefined && blockHash?.length !== 66) return usage("--block-hash takes the 32-byte hash of the block");
  if (chain === null || account === null || block === null) return usage("--chain, --account and --block are required: a decimal chain id, a 20-byte address, a block number");
  const subject: Subject = { chainId: chain.toString(10), account, block, blockHash };
  const accountResponses = values.get("--account-responses") ?? null;
  const signerResponses = values.get("--signer-responses") ?? null;
  const expectValue = values.get("--expect-singleton");
  if (command === "plan") {
    if (signerResponses !== null || expectValue !== undefined) return usage("plan takes --account-responses only");
    return { kind: "plan", subject, accountResponses };
  }
  if (accountResponses === null || signerResponses === null) return usage("assess needs --account-responses and --signer-responses");
  const expectSingleton = expectValue === undefined ? null : address(expectValue);
  if (expectValue !== undefined && expectSingleton === null) return usage("--expect-singleton takes a 20-byte address");
  return { kind: "assess", subject, accountResponses, signerResponses, expectSingleton, json };
}

export interface Run {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

const refused = (r: Refusal): Run => ({ exit: EXIT.REFUSED, stdout: "", stderr: `REFUSED ${r.code} (${r.stage} stage)${r.detail === "" ? "" : `: ${r.detail}`}\n` });
const batch = (plan: readonly RpcRequest[]): string => `${canonicalize(plan)}\n`;

/** `plan`: the first batch, or the second one when the answers to the first are given. */
export function runPlan(subject: Subject, accountBytes: Uint8Array | null): Run {
  if (accountBytes === null) return { exit: EXIT.OK, stdout: batch(accountPlan(subject)), stderr: "" };
  const second = secondPlan(subject, accountBytes);
  return second.ok ? { exit: EXIT.OK, stdout: batch(second.plan), stderr: "" } : refused(second);
}

/** `assess`: the report, as JCS text and one LF with `--json`, otherwise as lines of text. Exit 0 means a report was made, not what it says. */
export function runAssess(subject: Subject, accountBytes: Uint8Array, signerBytes: Uint8Array, expectSingleton: string | null, json: boolean): Run {
  const read = readStructure(subject, accountBytes, signerBytes, expectSingleton);
  if (!read.ok) return refused(read);
  const report = buildReport(subject, read, expectSingleton !== null);
  return { exit: EXIT.OK, stdout: json ? `${canonicalize(report)}\n` : renderReport(report), stderr: "" };
}
