/**
 * Admission of the answers to a read plan, and the control structure they show.
 *
 * Answers are matched to the plan by id, never by position. An id outside the plan or given twice refuses the whole
 * file, because nothing may be settled by which answer came first. An answer that is missing, null or an error is a
 * reading without a value; it is never read as zero, as empty or as absence.
 *
 * Two adapters share one neutral structure: an account without code (or with an EIP-7702 delegation) is one signer
 * with a rule of one, and an account that answers the Safe read interface is its owners with its threshold. A
 * contract that answers consistently is recorded as answering the interface; that is not proof of which code it runs.
 * Pure.
 */

import { parseStrictJson } from "../../../mcp/src/wallprint/strict-json.ts";
import { decodeAddressArray, decodeAddressPage, decodeAddressWord, decodeAsciiString, decodeUint, hexData, quantity } from "./abi.ts";
import { accountPlan, signersPlan, type RpcRequest, type Subject } from "./plan.ts";
import {
  DELEGATION_CODE_BYTES, DELEGATION_PREFIX, KEY_RULE_CHAINS, LIMITS, SENTINEL, ZERO_ADDRESS,
  type CodeKind, type Finality, type KeyBasis, type KeyStatus, type PathKind, type ReadingState, type RefusalCode, type Stage, type StructureKind,
} from "./vocabulary.ts";

export type Reading = { readonly state: "VALUE"; readonly value: unknown } | { readonly state: "NO_RESULT" } | { readonly state: "ERROR" };
export type Readings = ReadonlyMap<string, Reading>;

export interface Refusal {
  readonly ok: false;
  readonly code: RefusalCode;
  readonly stage: Stage;
  readonly detail: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Admit one file of answers against the plan it answers. */
export function admitResponses(stage: Stage, bytes: Uint8Array, plan: readonly RpcRequest[]): { readonly ok: true; readonly readings: Readings } | Refusal {
  const refuse = (code: RefusalCode, detail: string): Refusal => ({ ok: false, code, stage, detail });
  if (bytes.length > LIMITS.responseBytes) return refuse("RESPONSES_TOO_LARGE", `${bytes.length} bytes`);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return refuse("RESPONSES_NOT_UTF8", "");
  }
  const parsed = parseStrictJson(text, LIMITS.jsonDepth);
  if (!parsed.ok) return refuse("RESPONSES_NOT_JSON", parsed.problem);
  if (!Array.isArray(parsed.value)) return refuse("RESPONSES_NOT_A_BATCH", "");
  const expected = new Set(plan.map((r) => r.id));
  const readings = new Map<string, Reading>();
  for (const [i, item] of (parsed.value as unknown[]).entries()) {
    if (!isRecord(item) || item["jsonrpc"] !== "2.0") return refuse("RESPONSE_MALFORMED", `entry ${i}`);
    const id = item["id"];
    if (typeof id !== "string" || !expected.has(id)) return refuse("RESPONSE_ID_UNEXPECTED", `entry ${i}`);
    if (readings.has(id)) return refuse("RESPONSE_ID_DUPLICATE", id);
    const hasResult = Object.hasOwn(item, "result");
    const hasError = Object.hasOwn(item, "error");
    if (hasResult === hasError) return refuse("RESPONSE_MALFORMED", id);
    readings.set(id, hasError ? { state: "ERROR" } : item["result"] === null ? { state: "NO_RESULT" } : { state: "VALUE", value: item["result"] });
  }
  for (const id of expected) if (!readings.has(id)) readings.set(id, { state: "NO_RESULT" });
  return { ok: true, readings };
}

const valueOf = (readings: Readings, id: string): unknown => {
  const r = readings.get(id);
  return r?.state === "VALUE" ? r.value : undefined;
};

/** Both stages must come from the declared chain and name the planned block; the first stage fixes the block's hash. */
function checkHeader(stage: Stage, subject: Subject, readings: Readings): { readonly ok: true; readonly hash: string; readonly timestamp: bigint } | Refusal {
  const refuse = (code: RefusalCode, detail: string): Refusal => ({ ok: false, code, stage, detail });
  const chain = quantity(valueOf(readings, "chain"));
  if (chain === null) return refuse("CHAIN_NOT_READ", "");
  if (chain.toString(10) !== subject.chainId) return refuse("CHAIN_ID_MISMATCH", chain.toString(10));
  const block = valueOf(readings, "block");
  if (!isRecord(block)) return refuse("BLOCK_NOT_READ", "");
  const number = quantity(block["number"]);
  const hash = hexData(block["hash"]);
  const timestamp = quantity(block["timestamp"]);
  if (number === null || hash === null || hash.length !== 66 || timestamp === null) return refuse("BLOCK_NOT_READ", "");
  if (number !== subject.block) return refuse("BLOCK_NUMBER_MISMATCH", number.toString(10));
  return { ok: true, hash, timestamp };
}

function codeOf(value: unknown): { readonly kind: CodeKind; readonly delegate: string | null } {
  const code = hexData(value);
  if (code === null) return { kind: "NOT_READ", delegate: null };
  if (code === "0x") return { kind: "NONE", delegate: null };
  if (code.length === 2 + DELEGATION_CODE_BYTES * 2 && code.startsWith(`0x${DELEGATION_PREFIX}`)) return { kind: "DELEGATION", delegate: `0x${code.slice(8)}` };
  return { kind: "CONTRACT", delegate: null };
}

/**
 * The key rule. On a chain where it is defined, an account without code whose transaction count is above zero, or an
 * account whose code is an EIP-7702 delegation, has a signature by its key on chain. A count of zero shows only that
 * no such transaction exists on this chain at this block.
 */
export function keyStatusOf(chainId: string, code: CodeKind, txCount: bigint | null): { readonly keyStatus: KeyStatus; readonly basis: KeyBasis } {
  if (code === "NOT_READ") return { keyStatus: "NOT_READ", basis: null };
  if (code === "CONTRACT") return { keyStatus: "CONTRACT_SIGNER", basis: null };
  if (!KEY_RULE_CHAINS.includes(chainId)) return { keyStatus: "NOT_INFERRED", basis: null };
  if (code === "DELEGATION") return { keyStatus: "SIGNATURE_EXPOSURE_OBSERVED", basis: "EIP7702_DELEGATION" };
  if (txCount === null) return { keyStatus: "NOT_READ", basis: null };
  return txCount > 0n ? { keyStatus: "SIGNATURE_EXPOSURE_OBSERVED", basis: "OUTGOING_TRANSACTION" } : { keyStatus: "NO_OUTGOING_SIGNATURE_OBSERVED", basis: null };
}

export type ModuleList = "COMPLETE" | "INCOMPLETE" | "NOT_READ" | "NOT_APPLICABLE";

interface AccountStage {
  readonly hash: string;
  readonly timestamp: bigint;
  readonly finality: Finality;
  readonly kind: StructureKind;
  readonly adapter: "eoa" | "safe" | null;
  readonly ownCode: CodeKind;
  readonly ownTxCount: bigint | null;
  readonly required: bigint | null;
  readonly signerAddresses: readonly string[];
  readonly paths: readonly { readonly kind: PathKind; readonly address: string }[];
  readonly singleton: string | null;
  readonly version: string | null;
  readonly moduleList: ModuleList;
  readonly slotsNotRead: readonly string[];
}

const wellFormedList = (list: readonly string[]): boolean => new Set(list).size === list.length && !list.includes(ZERO_ADDRESS) && !list.includes(SENTINEL);

function finalityOf(subject: Subject, readings: Readings): Finality {
  const block = valueOf(readings, "finalized");
  const number = isRecord(block) ? quantity(block["number"]) : null;
  if (number === null) return "UNKNOWN_FINALITY";
  return number >= subject.block ? "FINALIZED" : "UNFINALIZED";
}

function readAccountStage(subject: Subject, readings: Readings): { readonly ok: true; readonly stage: AccountStage } | Refusal {
  const head = checkHeader("account", subject, readings);
  if (!head.ok) return head;
  const code = codeOf(valueOf(readings, "code"));
  const base = {
    hash: head.hash, timestamp: head.timestamp, finality: finalityOf(subject, readings), ownCode: code.kind, ownTxCount: quantity(valueOf(readings, "txCount")),
    required: null, signerAddresses: [], paths: [], singleton: null, version: null, moduleList: "NOT_APPLICABLE", slotsNotRead: [],
  } as const;
  if (code.kind === "NOT_READ") return { ok: true, stage: { ...base, kind: "NOT_READ", adapter: null } };
  if (code.kind === "NONE") return { ok: true, stage: { ...base, kind: "SINGLE_KEY", adapter: "eoa", required: 1n } };
  if (code.kind === "DELEGATION") return { ok: true, stage: { ...base, kind: "DELEGATED_SINGLE_KEY", adapter: "eoa", required: 1n, paths: [{ kind: "DELEGATE", address: code.delegate! }] } };

  const owners = decodeAddressArray(valueOf(readings, "owners"), LIMITS.signers);
  const threshold = decodeUint(valueOf(readings, "threshold"));
  const version = decodeAsciiString(valueOf(readings, "version"), LIMITS.versionBytes);
  const answers = owners !== null && owners.length > 0 && wellFormedList(owners) && threshold !== null && threshold >= 1n && threshold <= BigInt(owners.length) && version !== null;
  if (!answers) return { ok: true, stage: { ...base, kind: "UNRECOGNIZED_CONTRACT", adapter: null } };

  const paths: { kind: PathKind; address: string }[] = [];
  const page = decodeAddressPage(valueOf(readings, "modules"), LIMITS.modulePage);
  let moduleList: ModuleList = "NOT_READ";
  if (page !== null && wellFormedList(page.addresses)) {
    moduleList = page.next === SENTINEL ? "COMPLETE" : "INCOMPLETE";
    for (const m of page.addresses) paths.push({ kind: "MODULE", address: m });
  }
  const slotsNotRead: string[] = [];
  const slot = (id: string): string | null => {
    const a = decodeAddressWord(valueOf(readings, id));
    if (a === null) slotsNotRead.push(id);
    return a === null || a === ZERO_ADDRESS ? null : a;
  };
  for (const [id, kind] of [["guard", "GUARD"], ["moduleGuard", "MODULE_GUARD"], ["fallbackHandler", "FALLBACK_HANDLER"]] as const) {
    const a = slot(id);
    if (a !== null) paths.push({ kind, address: a });
  }
  const singleton = slot("singleton");
  return { ok: true, stage: { ...base, kind: "THRESHOLD_SIGNERS", adapter: "safe", required: threshold, signerAddresses: owners, paths, singleton, version, moduleList, slotsNotRead } };
}

export interface Signer {
  readonly address: string;
  readonly code: CodeKind;
  readonly outgoingTransactions: string | null;
  readonly keyStatus: KeyStatus;
  readonly basis: KeyBasis;
}

export interface OtherPath {
  readonly kind: PathKind;
  readonly address: string;
  readonly code: CodeKind;
}

export type Comparison = "MATCH" | "DIFFERENT" | "NOT_READ" | "NOT_COMPARED";

export interface Structure {
  readonly kind: StructureKind;
  readonly adapter: "eoa" | "safe" | null;
  readonly required: string | null;
  readonly signers: readonly Signer[];
  readonly otherPaths: readonly OtherPath[];
  readonly implementation: { readonly singleton: string | null; readonly version: string; readonly comparison: Comparison } | null;
  readonly moduleList: ModuleList;
  readonly slotsNotRead: readonly string[];
}

export interface StructureRead {
  readonly ok: true;
  readonly block: { readonly number: string; readonly hash: string; readonly timestamp: string };
  readonly finality: Finality;
  readonly structure: Structure;
  readonly readings: { readonly account: Readonly<Record<string, ReadingState>>; readonly signers: Readonly<Record<string, ReadingState>> };
}

const states = (readings: Readings): Record<string, ReadingState> => Object.fromEntries([...readings].map(([id, r]) => [id, r.state]));

const signerOf = (chainId: string, a: string, code: CodeKind, txCount: bigint | null): Signer => ({
  address: a, code, outgoingTransactions: txCount === null ? null : txCount.toString(10), ...keyStatusOf(chainId, code, txCount),
});

/** The second plan, which depends on what the first stage showed. */
export function secondPlan(subject: Subject, accountBytes: Uint8Array): { readonly ok: true; readonly plan: RpcRequest[] } | Refusal {
  const admitted = admitResponses("account", accountBytes, accountPlan(subject));
  if (!admitted.ok) return admitted;
  const first = readAccountStage(subject, admitted.readings);
  if (!first.ok) return first;
  return { ok: true, plan: signersPlan(subject, first.stage.signerAddresses, first.stage.paths.map((p) => p.address)) };
}

/** Read the control structure from the answers to both plans. `expectSingleton` is the implementation address the caller expects, or null. */
export function readStructure(subject: Subject, accountBytes: Uint8Array, signerBytes: Uint8Array, expectSingleton: string | null): StructureRead | Refusal {
  const admittedAccount = admitResponses("account", accountBytes, accountPlan(subject));
  if (!admittedAccount.ok) return admittedAccount;
  const first = readAccountStage(subject, admittedAccount.readings);
  if (!first.ok) return first;
  const stage = first.stage;

  const admittedSigners = admitResponses("signers", signerBytes, signersPlan(subject, stage.signerAddresses, stage.paths.map((p) => p.address)));
  if (!admittedSigners.ok) return admittedSigners;
  const second = admittedSigners.readings;
  const head = checkHeader("signers", subject, second);
  if (!head.ok) return head;
  if (head.hash !== stage.hash) return { ok: false, code: "BLOCK_HASH_MISMATCH", stage: "signers", detail: "" };

  let signers: Signer[] = [];
  if (stage.adapter === "eoa") signers = [signerOf(subject.chainId, subject.account, stage.ownCode, stage.ownTxCount)];
  if (stage.adapter === "safe") {
    signers = stage.signerAddresses.map((a, i) => signerOf(subject.chainId, a, codeOf(valueOf(second, `signer.${i}.code`)).kind, quantity(valueOf(second, `signer.${i}.txCount`))));
  }
  const otherPaths = stage.paths.map((p, i) => ({ kind: p.kind, address: p.address, code: codeOf(valueOf(second, `path.${i}.code`)).kind }));
  const comparison: Comparison = expectSingleton === null ? "NOT_COMPARED" : stage.singleton === null ? "NOT_READ" : stage.singleton === expectSingleton ? "MATCH" : "DIFFERENT";
  return {
    ok: true,
    block: { number: subject.block.toString(10), hash: stage.hash, timestamp: stage.timestamp.toString(10) },
    finality: stage.finality,
    structure: {
      kind: stage.kind, adapter: stage.adapter, required: stage.required === null ? null : stage.required.toString(10), signers, otherPaths,
      implementation: stage.adapter === "safe" ? { singleton: stage.singleton, version: stage.version!, comparison } : null,
      moduleList: stage.moduleList, slotsNotRead: stage.slotsNotRead,
    },
    readings: { account: states(admittedAccount.readings), signers: states(second) },
  };
}
