/**
 * Admission of the answers to a read plan, and the control structure they show.
 *
 * Answers are matched to the plan by id, never by position. An id outside the plan or given twice refuses the whole
 * file, because nothing may be settled by which answer came first. An answer that is missing, null or an error is a
 * reading without a value; it is never read as zero, as empty or as absence. Two readings that cannot both be true
 * (a delegation on an address that never raised its count) are not read.
 *
 * Two adapters share one neutral structure: an address without code (or with an EIP-7702 delegation) is read as one
 * presumed signer with a rule of one, and an account that answers the Safe read interface is its owners with its
 * threshold. A contract that answers consistently is recorded as answering the interface; that is not proof of which
 * code it runs. Pure.
 */

import { parseStrictJson } from "../../../mcp/src/wallprint/strict-json.ts";
import { decodeAddressArray, decodeAddressPage, decodeAddressWord, decodeAsciiString, decodeUint, hexData, quantity } from "./abi.ts";
import { accountPlan, readId, signersPlan, type RpcRequest, type Subject } from "./plan.ts";
import {
  DELEGATION_CODE_BYTES, DELEGATION_PREFIX, KEY_RULE_CHAINS, LIMITS, MAX_TRANSACTION_COUNT, SENTINEL, ZERO_ADDRESS,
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

/** A block header as far as the reader uses it: number, a 32-byte hash and a timestamp, all well formed, or null. */
function blockOf(value: unknown): { readonly number: bigint; readonly hash: string; readonly timestamp: bigint } | null {
  if (!isRecord(value)) return null;
  const number = quantity(value["number"]);
  const hash = hexData(value["hash"]);
  const timestamp = quantity(value["timestamp"]);
  return number === null || hash === null || hash.length !== 66 || timestamp === null ? null : { number, hash, timestamp };
}

/** Both stages must come from the declared chain and name the planned block; the first stage fixes the block's hash. */
function checkHeader(stage: Stage, subject: Subject, readings: Readings): { readonly ok: true; readonly hash: string; readonly timestamp: bigint } | Refusal {
  const refuse = (code: RefusalCode, detail: string): Refusal => ({ ok: false, code, stage, detail });
  const chain = quantity(valueOf(readings, readId(subject, subject.account, `${stage}.chain`)));
  if (chain === null) return refuse("CHAIN_NOT_READ", "");
  if (chain.toString(10) !== subject.chainId) return refuse("CHAIN_ID_MISMATCH", chain.toString(10));
  const block = blockOf(valueOf(readings, readId(subject, subject.account, `${stage}.block`)));
  if (block === null) return refuse("BLOCK_NOT_READ", "");
  if (block.number !== subject.block) return refuse("BLOCK_NUMBER_MISMATCH", block.number.toString(10));
  if (subject.blockHash !== null && block.hash !== subject.blockHash) return refuse("BLOCK_HASH_MISMATCH", "the node reports another block at this height");
  return { ok: true, hash: block.hash, timestamp: block.timestamp };
}

/**
 * What the node reported as finalized, set against the planned block. A finalized block at the planned height with
 * another hash means the planned block is not the one the node finalized: two forks, refused by the caller.
 */
function finalityOf(subject: Subject, readings: Readings, hash: string): Finality | "FORK" {
  const finalized = blockOf(valueOf(readings, readId(subject, subject.account, "account.finalized")));
  if (finalized === null) return "UNKNOWN_FINALITY";
  if (finalized.number === subject.block) return finalized.hash === hash ? "FINALIZED" : "FORK";
  return finalized.number > subject.block ? "FINALIZED" : "UNFINALIZED";
}

function codeOf(value: unknown): { readonly kind: CodeKind; readonly delegate: string | null } {
  const code = hexData(value);
  if (code === null) return { kind: "NOT_READ", delegate: null };
  if (code === "0x") return { kind: "NONE", delegate: null };
  if (code.length === 2 + DELEGATION_CODE_BYTES * 2 && code.startsWith(`0x${DELEGATION_PREFIX}`)) {
    const delegate = `0x${code.slice(8)}`;
    // Delegating to the zero address clears the code, so a designator that names it cannot be on chain.
    return delegate === ZERO_ADDRESS ? { kind: "NOT_READ", delegate: null } : { kind: "DELEGATION", delegate };
  }
  return { kind: "CONTRACT", delegate: null };
}

/**
 * The key rule. On a chain where it is defined, an address without code whose transaction count is above zero, or
 * an address whose code is an EIP-7702 delegation, is read as exposure inferred from state: if a key controls the address, a signature by it is on chain. No signature
 * is read. A count of zero shows
 * only that no transaction from the address exists on this chain at this block. A delegation needs a count of at
 * least one (its authorization raised it), and no count exceeds the protocol's maximum; other pairs are not read.
 */
export function keyStatusOf(chainId: string, code: CodeKind, txCount: bigint | null): { readonly keyStatus: KeyStatus; readonly basis: KeyBasis } {
  if (code === "NOT_READ") return { keyStatus: "NOT_READ", basis: null };
  if (code === "CONTRACT") return { keyStatus: "CONTRACT_SIGNER", basis: null };
  if (!KEY_RULE_CHAINS.includes(chainId)) return { keyStatus: "NOT_INFERRED", basis: null };
  if (txCount === null || txCount > MAX_TRANSACTION_COUNT) return { keyStatus: "NOT_READ", basis: null };
  if (code === "DELEGATION") return txCount >= 1n ? { keyStatus: "EXPOSURE_INFERRED_FROM_STATE", basis: "EIP7702_DELEGATION" } : { keyStatus: "NOT_READ", basis: null };
  return txCount > 0n ? { keyStatus: "EXPOSURE_INFERRED_FROM_STATE", basis: "TRANSACTION_COUNT_ABOVE_ZERO" } : { keyStatus: "TRANSACTION_COUNT_ZERO", basis: null };
}

export type ModuleList = "COMPLETE" | "INCOMPLETE" | "NOT_READ" | "NOT_APPLICABLE";

interface AccountStage {
  readonly hash: string;
  readonly timestamp: bigint;
  readonly finality: Finality;
  readonly kind: StructureKind;
  readonly adapter: "address" | "safe" | null;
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

function readAccountStage(subject: Subject, readings: Readings): { readonly ok: true; readonly stage: AccountStage } | Refusal {
  const head = checkHeader("account", subject, readings);
  if (!head.ok) return head;
  const finality = finalityOf(subject, readings, head.hash);
  if (finality === "FORK") return { ok: false, code: "BLOCK_HASH_MISMATCH", stage: "account", detail: "the finalized block at this height has another hash" };
  const at = (name: string): unknown => valueOf(readings, readId(subject, subject.account, name));
  const code = codeOf(at("code"));
  const base = {
    hash: head.hash, timestamp: head.timestamp, finality, ownCode: code.kind, ownTxCount: quantity(at("txCount")),
    required: null, signerAddresses: [], paths: [], singleton: null, version: null, moduleList: "NOT_APPLICABLE", slotsNotRead: [],
  } as const;
  if (code.kind === "NOT_READ") return { ok: true, stage: { ...base, kind: "NOT_READ", adapter: null } };
  if (code.kind === "NONE") return { ok: true, stage: { ...base, kind: "NO_CODE", adapter: "address", required: 1n } };
  if (code.kind === "DELEGATION") return { ok: true, stage: { ...base, kind: "DELEGATED", adapter: "address", required: 1n, paths: [{ kind: "DELEGATE", address: code.delegate! }] } };

  const owners = decodeAddressArray(at("owners"), LIMITS.signers);
  const threshold = decodeUint(at("threshold"));
  const version = decodeAsciiString(at("version"), LIMITS.versionBytes);
  const answers = owners !== null && owners.length > 0 && wellFormedList(owners) && threshold !== null && threshold >= 1n && threshold <= BigInt(owners.length) && version !== null;
  if (!answers) return { ok: true, stage: { ...base, kind: "UNRECOGNIZED_CONTRACT", adapter: null } };

  const paths: { kind: PathKind; address: string }[] = [];
  const page = decodeAddressPage(at("modules"), LIMITS.modulePage);
  let moduleList: ModuleList = "NOT_READ";
  if (page !== null && wellFormedList(page.addresses)) {
    moduleList = page.next === SENTINEL ? "COMPLETE" : "INCOMPLETE";
    for (const m of page.addresses) paths.push({ kind: "MODULE", address: m });
  }
  const slotsNotRead: string[] = [];
  const slot = (name: string): string | null => {
    const a = decodeAddressWord(at(name));
    if (a === null) slotsNotRead.push(name);
    return a === null || a === ZERO_ADDRESS ? null : a;
  };
  for (const [name, kind] of [["guard", "GUARD"], ["moduleGuard", "MODULE_GUARD"], ["fallbackHandler", "FALLBACK_HANDLER"]] as const) {
    const a = slot(name);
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
  readonly adapter: "address" | "safe" | null;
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

const secondOf = (subject: Subject, stage: AccountStage): RpcRequest[] => signersPlan(subject, stage.signerAddresses, stage.paths.map((p) => p.address));

/** The second plan, which depends on what the first stage showed. */
export function secondPlan(subject: Subject, accountBytes: Uint8Array): { readonly ok: true; readonly plan: RpcRequest[] } | Refusal {
  const admitted = admitResponses("account", accountBytes, accountPlan(subject));
  if (!admitted.ok) return admitted;
  const first = readAccountStage(subject, admitted.readings);
  if (!first.ok) return first;
  return { ok: true, plan: secondOf(subject, first.stage) };
}

/** Read the control structure from the answers to both plans. `expectSingleton` is the implementation address the caller expects, or null. */
export function readStructure(subject: Subject, accountBytes: Uint8Array, signerBytes: Uint8Array, expectSingleton: string | null): StructureRead | Refusal {
  const admittedAccount = admitResponses("account", accountBytes, accountPlan(subject));
  if (!admittedAccount.ok) return admittedAccount;
  const first = readAccountStage(subject, admittedAccount.readings);
  if (!first.ok) return first;
  const stage = first.stage;

  const admittedSigners = admitResponses("signers", signerBytes, secondOf(subject, stage));
  if (!admittedSigners.ok) return admittedSigners;
  const second = admittedSigners.readings;
  const head = checkHeader("signers", subject, second);
  if (!head.ok) return head;
  if (head.hash !== stage.hash) return { ok: false, code: "BLOCK_HASH_MISMATCH", stage: "signers", detail: "" };

  const read = (a: string, name: string): unknown => valueOf(second, readId(subject, a, name));
  let signers: Signer[] = [];
  if (stage.adapter === "address") signers = [signerOf(subject.chainId, subject.account, stage.ownCode, stage.ownTxCount)];
  if (stage.adapter === "safe") signers = stage.signerAddresses.map((a) => signerOf(subject.chainId, a, codeOf(read(a, "signer.code")).kind, quantity(read(a, "signer.txCount"))));
  const otherPaths = stage.paths.map((p) => ({ kind: p.kind, address: p.address, code: codeOf(read(p.address, "path.code")).kind }));
  const comparison: Comparison =
    expectSingleton === null ? "NOT_COMPARED"
    : stage.singleton === null ? (stage.slotsNotRead.includes("singleton") ? "NOT_READ" : "DIFFERENT")
    : stage.singleton === expectSingleton ? "MATCH" : "DIFFERENT";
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
