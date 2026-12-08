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
 * Every state read names the same block by number; the one exception asks which block the node reports as
 * finalized. Each stage also reads the planned block's header, and the reader refuses two stages whose block hashes
 * differ, so answers from two forks are never combined. Pure.
 */

import { padAddress, padUint, toQuantity } from "./abi.ts";
import { LIMITS, SELECTORS, SENTINEL, SINGLETON_SLOT, SLOTS, type ReadMethod, type Stage } from "./vocabulary.ts";

export interface Subject {
  /** Decimal chain id, as the caller declares it. The reader refuses readings from a node that reports another. */
  readonly chainId: string;
  /** The account, lower case. */
  readonly account: string;
  /** The block every reading is taken at. */
  readonly block: bigint;
}

export interface RpcRequest {
  readonly jsonrpc: "2.0";
  readonly id: string;
  readonly method: ReadMethod;
  readonly params: readonly unknown[];
}

/** The id of one reading: chain, block, the address read and the reading's name. */
export const readId = (subject: Subject, address: string, name: string): string => `${subject.chainId}/${subject.block.toString(10)}/${address}/${name}`;

const request = (id: string, method: ReadMethod, params: readonly unknown[]): RpcRequest => ({ jsonrpc: "2.0", id, method, params });

/** A call object carries the target and the call data and nothing else: no sender, value, gas or fee. */
const call = (id: string, to: string, data: string, block: string): RpcRequest => request(id, "eth_call", [{ data, to }, block]);

function header(subject: Subject, stage: Stage, block: string): RpcRequest[] {
  return [
    request(readId(subject, subject.account, `${stage}.chain`), "eth_chainId", []),
    request(readId(subject, subject.account, `${stage}.block`), "eth_getBlockByNumber", [block, false]),
  ];
}

/** Stage one: what the account is and, where it answers the Safe read interface, its signers, rule and other control paths. */
export function accountPlan(subject: Subject): RpcRequest[] {
  const block = toQuantity(subject.block);
  const a = subject.account;
  const id = (name: string): string => readId(subject, a, name);
  const modulesPage = `${SELECTORS["getModulesPaginated(address,uint256)"]}${padAddress(SENTINEL)}${padUint(BigInt(LIMITS.modulePage))}`;
  return [
    ...header(subject, "account", block),
    request(id("account.finalized"), "eth_getBlockByNumber", ["finalized", false]),
    request(id("code"), "eth_getCode", [a, block]),
    request(id("txCount"), "eth_getTransactionCount", [a, block]),
    request(id("singleton"), "eth_getStorageAt", [a, SINGLETON_SLOT, block]),
    call(id("version"), a, SELECTORS["VERSION()"], block),
    call(id("owners"), a, SELECTORS["getOwners()"], block),
    call(id("threshold"), a, SELECTORS["getThreshold()"], block),
    call(id("modules"), a, modulesPage, block),
    request(id("guard"), "eth_getStorageAt", [a, SLOTS["guard_manager.guard.address"], block]),
    request(id("moduleGuard"), "eth_getStorageAt", [a, SLOTS["module_manager.module_guard.address"], block]),
    request(id("fallbackHandler"), "eth_getStorageAt", [a, SLOTS["fallback_manager.handler.address"], block]),
  ];
}

/**
 * Stage two: for each signer its code and transaction count, and for each other control path whether it has code.
 * An address that is several paths at once (a module that is also the guard) is asked about once.
 */
export function signersPlan(subject: Subject, signers: readonly string[], paths: readonly string[]): RpcRequest[] {
  const block = toQuantity(subject.block);
  const out = header(subject, "signers", block);
  for (const s of signers) {
    out.push(request(readId(subject, s, "signer.code"), "eth_getCode", [s, block]));
    out.push(request(readId(subject, s, "signer.txCount"), "eth_getTransactionCount", [s, block]));
  }
  for (const p of new Set(paths)) out.push(request(readId(subject, p, "path.code"), "eth_getCode", [p, block]));
  return out;
}
