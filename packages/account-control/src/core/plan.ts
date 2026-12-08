/**
 * Read plans: the JSON-RPC 2.0 batch requests whose answers the reader interprets. A plan is text for its caller to
 * send to a node of the caller's choosing with the caller's own tool; nothing here sends it. Each plan is a pure
 * function of the subject (and, for the second stage, of what the first stage showed), so the reader rebuilds the
 * plan itself and never takes the questions from the file that holds the answers.
 *
 * An answer carries nothing of its question but the id, so every id names what was asked: the chain, the block, the
 * address read and the reading. Answers taken for another chain, block, account or signer therefore carry ids the
 * plan does not contain and are refused, instead of being read as answers to this plan.
 *
 * Which block a state read is about depends on how it names the block:
 *  - by hash (EIP-1898, with `requireCanonical`), when the caller gives the block's hash. The node then answers
 *    about that one block or with an error, whatever its chain does between or within the batches, so every state
 *    answer of both stages is about the same block. This is the form to prefer.
 *  - by number, otherwise. The node answers about whichever block it has at that height when each request arrives.
 *    If its chain reorganizes meanwhile, answers of one plan can come from different blocks. The header each stage
 *    also reads shows the block the node had at that height at one moment; comparing the two headers narrows the
 *    gap and does not close it. A report made from such reads says so (STATE_READS_PINNED_BY_NUMBER).
 * Each stage reads the block's header by number in both forms, and one request asks which block the node reports as
 * finalized; neither is a state read. Pure.
 */

import { padAddress, padUint, toQuantity } from "./abi.ts";
import { LIMITS, SELECTORS, SENTINEL, SINGLETON_SLOT, SLOTS, type ReadMethod, type Stage } from "./vocabulary.ts";

export interface Subject {
  /** Decimal chain id, as the caller declares it. The reader refuses readings from a node that reports another. */
  readonly chainId: string;
  /** The account, lower case. */
  readonly account: string;
  /** The height of the block every reading is taken at. */
  readonly block: bigint;
  /** The hash of that block, to pin the state reads to it, or null to name the block by number. */
  readonly blockHash: string | null;
}

export interface RpcRequest {
  readonly jsonrpc: "2.0";
  readonly id: string;
  readonly method: ReadMethod;
  readonly params: readonly unknown[];
}

/** The id of one reading: chain, block (its height, and its hash when the reads are pinned to it), the address read and the reading's name. */
export const readId = (subject: Subject, address: string, name: string): string =>
  `${subject.chainId}/${subject.block.toString(10)}${subject.blockHash === null ? "" : `@${subject.blockHash}`}/${address}/${name}`;

/** How a state read names its block: by hash where the caller gave one, by number otherwise. */
const stateBlock = (subject: Subject): unknown => (subject.blockHash === null ? toQuantity(subject.block) : { blockHash: subject.blockHash, requireCanonical: true });

const request = (id: string, method: ReadMethod, params: readonly unknown[]): RpcRequest => ({ jsonrpc: "2.0", id, method, params });

/** A call object carries the target and the call data and nothing else: no sender, value, gas or fee. */
const call = (id: string, to: string, data: string, at: unknown): RpcRequest => request(id, "eth_call", [{ data, to }, at]);

function header(subject: Subject, stage: Stage): RpcRequest[] {
  return [
    request(readId(subject, subject.account, `${stage}.chain`), "eth_chainId", []),
    request(readId(subject, subject.account, `${stage}.block`), "eth_getBlockByNumber", [toQuantity(subject.block), false]),
  ];
}

/** Stage one: what the account is and, where it answers the Safe read interface, its signers, rule and other control paths. */
export function accountPlan(subject: Subject): RpcRequest[] {
  const at = stateBlock(subject);
  const a = subject.account;
  const id = (name: string): string => readId(subject, a, name);
  const modulesPage = `${SELECTORS["getModulesPaginated(address,uint256)"]}${padAddress(SENTINEL)}${padUint(BigInt(LIMITS.modulePage))}`;
  return [
    ...header(subject, "account"),
    request(id("account.finalized"), "eth_getBlockByNumber", ["finalized", false]),
    request(id("code"), "eth_getCode", [a, at]),
    request(id("txCount"), "eth_getTransactionCount", [a, at]),
    request(id("singleton"), "eth_getStorageAt", [a, SINGLETON_SLOT, at]),
    call(id("version"), a, SELECTORS["VERSION()"], at),
    call(id("owners"), a, SELECTORS["getOwners()"], at),
    call(id("threshold"), a, SELECTORS["getThreshold()"], at),
    call(id("modules"), a, modulesPage, at),
    request(id("guard"), "eth_getStorageAt", [a, SLOTS["guard_manager.guard.address"], at]),
    request(id("moduleGuard"), "eth_getStorageAt", [a, SLOTS["module_manager.module_guard.address"], at]),
    request(id("fallbackHandler"), "eth_getStorageAt", [a, SLOTS["fallback_manager.handler.address"], at]),
  ];
}

/**
 * Stage two: for each signer its code and transaction count, and for each other control path whether it has code.
 * An address that is several paths at once (a module that is also the guard) is asked about once.
 */
export function signersPlan(subject: Subject, signers: readonly string[], paths: readonly string[]): RpcRequest[] {
  const at = stateBlock(subject);
  const out = header(subject, "signers");
  for (const s of signers) {
    out.push(request(readId(subject, s, "signer.code"), "eth_getCode", [s, at]));
    out.push(request(readId(subject, s, "signer.txCount"), "eth_getTransactionCount", [s, at]));
  }
  for (const p of new Set(paths)) out.push(request(readId(subject, p, "path.code"), "eth_getCode", [p, at]));
  return out;
}
