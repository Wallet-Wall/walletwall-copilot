/**
 * A synthetic chain for the tests: declared accounts, and a responder that answers a read plan from them. Its ABI
 * encoder is written here, apart from the reader's decoder, so a test compares two pieces of code and not one piece
 * with itself. The responder answers a call only when its data is exactly what the interface takes. Every address,
 * hash and amount is synthetic; no real account appears anywhere in this package.
 */

import { runAssess, runPlan } from "../../src/core/assess.ts";
import type { RpcRequest, Subject } from "../../src/core/plan.ts";

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
/** A synthetic address: one hexadecimal digit repeated forty times, the form the repository's hygiene test admits. */
export const addr = (digit: string): string => `0x${digit.repeat(40)}`;

// Written out here on purpose: the tests do not take the interface constants from the code they check.
export const SEL = { owners: "0xa0e67e2b", threshold: "0xe75235b8", version: "0xffa1ad74", modules: "0xcc2f8452" } as const;
export const SLOT = {
  guard: "0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8",
  moduleGuard: "0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947",
  fallbackHandler: "0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5",
} as const;
export const MARKER = `0x${"0".repeat(39)}1`;

const word = (hex: string): string => hex.padStart(64, "0");
export const encUint = (n: bigint): string => `0x${word(n.toString(16))}`;
export const encAddressWord = (a: string): string => `0x${word(a.slice(2))}`;
export const encAddressArray = (list: readonly string[]): string => `0x${word("20")}${word(list.length.toString(16))}${list.map((a) => word(a.slice(2))).join("")}`;
export const encPage = (list: readonly string[], next: string): string => `0x${word("40")}${word(next.slice(2))}${word(list.length.toString(16))}${list.map((a) => word(a.slice(2))).join("")}`;
export function encString(text: string): string {
  const hex = [...text].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  return `0x${word("20")}${word(text.length.toString(16))}${hex.padEnd(Math.ceil(hex.length / 64) * 64, "0")}`;
}
/** The call data of the one call that takes arguments: the first page of fifty modules, from the list marker. */
export const MODULES_CALL = `${SEL.modules}${word(MARKER.slice(2))}${word("32")}`;

/** The marker a test puts in place of a value to make the node answer with an error object. */
export const FAIL = Symbol("error answer");
export type Answer = string | typeof FAIL;

export interface Account {
  code?: Answer;
  txCount?: bigint | typeof FAIL;
  storage?: Record<string, Answer>;
  calls?: Record<string, Answer>;
}

export interface World {
  chainId: bigint;
  /** The one block this chain has at the planned height, and its hash. */
  block: bigint;
  hash: string;
  timestamp: bigint;
  /** The number the node reports as finalized, or null for a node that does not know the tag. */
  finalized: bigint | null;
  /** Set to make the node report another hash for its finalized block than the chain has at that height. */
  finalizedHash?: string;
  /** False for a node that does not answer a state read that names its block by hash. */
  hashPinning?: boolean;
  accounts: Record<string, Account>;
}

export interface SafeShape {
  owners: readonly string[];
  threshold: bigint;
  version?: string;
  modules?: readonly string[];
  modulesNext?: string;
  guard?: string;
  moduleGuard?: string;
  fallbackHandler?: string;
  singleton?: string;
}

export const SINGLETON = addr("e");

/** An account that answers the Safe read interface as declared. */
export function safeAccount(shape: SafeShape): Account {
  const zero = addr("0");
  return {
    code: "0x6080604052",
    txCount: 1n,
    storage: {
      "0x0": encAddressWord(shape.singleton ?? SINGLETON),
      [SLOT.guard]: encAddressWord(shape.guard ?? zero),
      [SLOT.moduleGuard]: encAddressWord(shape.moduleGuard ?? zero),
      [SLOT.fallbackHandler]: encAddressWord(shape.fallbackHandler ?? zero),
    },
    calls: {
      [SEL.owners]: encAddressArray(shape.owners),
      [SEL.threshold]: encUint(shape.threshold),
      [SEL.version]: encString(shape.version ?? "1.4.1"),
      [MODULES_CALL]: encPage(shape.modules ?? [], shape.modulesNext ?? MARKER),
    },
  };
}

export const eoa = (txCount: bigint): Account => ({ code: "0x", txCount });
export const delegated = (delegate: string, txCount = 1n): Account => ({ code: `0xef0100${delegate.slice(2)}`, txCount });
export const contract = (): Account => ({ code: "0x6001600155", txCount: 1n });

export const BLOCK = 1000n;
export const HASH = `0x${"b1".repeat(32)}`;
export const OTHER_HASH = `0x${"f1".repeat(32)}`;

export function world(accounts: Record<string, Account>, over: Partial<World> = {}): World {
  return { chainId: 1n, block: BLOCK, hash: HASH, timestamp: 1700000000n, finalized: 1200n, accounts, ...over };
}

const q = (n: bigint): string => `0x${n.toString(16)}`;
const header = (w: World, n: bigint): Record<string, string> => ({ number: q(n), hash: n === w.block ? w.hash : OTHER_HASH, timestamp: q(w.timestamp) });

function answer(w: World, r: RpcRequest): unknown {
  const p = r.params;
  if (r.method === "eth_chainId") return q(w.chainId);
  if (r.method === "eth_getBlockByNumber") {
    if (p[0] !== "finalized") return header(w, BigInt(p[0] as string));
    if (w.finalized === null) return FAIL;
    return w.finalizedHash === undefined ? header(w, w.finalized) : { ...header(w, w.finalized), hash: w.finalizedHash };
  }
  // A state read is answered only for this chain's one block: by number at that height, or by exactly its hash with requireCanonical.
  const at = p.at(-1);
  if (typeof at === "string" ? at !== q(w.block) : w.hashPinning === false || JSON.stringify(at) !== JSON.stringify({ blockHash: w.hash, requireCanonical: true })) return FAIL;
  const target = r.method === "eth_call" ? (p[0] as { to: string }).to : (p[0] as string);
  const account = w.accounts[target] ?? {};
  if (r.method === "eth_getCode") return account.code ?? "0x";
  if (r.method === "eth_getTransactionCount") return account.txCount === FAIL ? FAIL : q(account.txCount ?? 0n);
  if (r.method === "eth_getStorageAt") return account.storage?.[p[1] as string] ?? encUint(0n);
  return account.calls?.[(p[0] as { data: string }).data] ?? FAIL;
}

/** The batch answer a node holding `w` gives to `plan`, as the text of a file. `edit` changes the entries before they are written. */
export function respond(w: World, plan: readonly RpcRequest[], edit: (entries: Record<string, unknown>[]) => Record<string, unknown>[] = (e) => e): string {
  const entries = plan.map((r): Record<string, unknown> => {
    const result = answer(w, r);
    return result === FAIL ? { jsonrpc: "2.0", id: r.id, error: { code: "-32000", message: "execution reverted" } } : { jsonrpc: "2.0", id: r.id, result };
  });
  return `${JSON.stringify(edit(entries))}\n`;
}

export interface Session {
  subject: Subject;
  accountRequest: string;
  accountResponse: string;
  signersRequest: string;
  signersResponse: string;
}

/** Both stages against one world, as a caller would run them: plan, answer, plan again, answer. */
export function session(w: World, account: string, over: { chainId?: string; block?: bigint; blockHash?: string | null } = {}): Session {
  const subject: Subject = { chainId: over.chainId ?? w.chainId.toString(10), account, block: over.block ?? BLOCK, blockHash: over.blockHash === undefined ? w.hash : over.blockHash };
  const first = runPlan(subject, null);
  const accountResponse = respond(w, JSON.parse(first.stdout) as RpcRequest[]);
  const second = runPlan(subject, utf8(accountResponse));
  if (second.exit !== 0) throw new Error(`second plan refused: ${second.stderr}`);
  return { subject, accountRequest: first.stdout, accountResponse, signersRequest: second.stdout, signersResponse: respond(w, JSON.parse(second.stdout) as RpcRequest[]) };
}

export interface ReportView {
  structure: {
    kind: string; adapter: string | null; required: string | null; moduleList: string; slotsNotRead: string[];
    signers: { address: string; keyStatus: string; basis: string | null; code: string; outgoingTransactions: string | null }[];
    otherPaths: { kind: string; address: string; code: string }[];
    implementation: { comparison: string; version: string; singleton: string | null } | null;
  };
  assessment: { value: string; evidence: string; counts: Record<string, string | null>; limitations: string[]; doesNotEstablish: string[] };
  subject: { finality: string; blockPinning: string };
  readings: { account: Record<string, string>; signers: Record<string, string> };
}

/** The report for a session, parsed; throws when the inputs were refused. */
export function report(s: Session, expectSingleton: string | null = null): ReportView {
  const run = runAssess(s.subject, utf8(s.accountResponse), utf8(s.signersResponse), expectSingleton, true);
  if (run.exit !== 0) throw new Error(`refused: ${run.stderr}`);
  return JSON.parse(run.stdout) as ReportView;
}

export const assessWorld = (w: World, account: string, over: { chainId?: string; block?: bigint; blockHash?: string | null } = {}, expect: string | null = null): ReportView => report(session(w, account, over), expect);

/** One entry of an answers file changed, the rest kept. */
export const editEntries = (text: string, edit: (e: Record<string, unknown>[]) => unknown): string => JSON.stringify(edit(JSON.parse(text) as Record<string, unknown>[]));

// The example package of packages/account-control/examples/: three synthetic signers, two required, two exposed.
export const EXAMPLE_ACCOUNT = addr("5");
export const EXAMPLE_OWNERS = [addr("a"), addr("b"), addr("c")] as const;
export function exampleFiles(): Record<string, string> {
  const w = world({ [EXAMPLE_ACCOUNT]: safeAccount({ owners: EXAMPLE_OWNERS, threshold: 2n }), [EXAMPLE_OWNERS[0]]: eoa(7n), [EXAMPLE_OWNERS[1]]: eoa(0n), [EXAMPLE_OWNERS[2]]: eoa(3n) });
  const s = session(w, EXAMPLE_ACCOUNT);
  const run = (json: boolean): string => runAssess(s.subject, utf8(s.accountResponse), utf8(s.signersResponse), SINGLETON, json).stdout;
  return {
    "account.request.json": s.accountRequest, "account.response.json": s.accountResponse,
    "signers.request.json": s.signersRequest, "signers.response.json": s.signersResponse, "report.json": run(true), "report.txt": run(false),
  };
}
