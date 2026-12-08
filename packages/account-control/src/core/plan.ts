/**
 * Read plans: the JSON-RPC 2.0 batch requests whose answers the reader interprets. A plan is text for its caller to
 * send to a node of the caller's choosing with the caller's own tool; nothing here sends it. Each plan is a pure
 * function of the subject (and, for the second stage, of what the first stage showed), so the reader rebuilds the
 * plan itself and never takes the questions from the file that holds the answers.
 *
 * Every read names the same block by number. Each stage also reads that block's header, and the reader refuses two
 * stages whose block hashes differ, so answers from two forks are never combined. Pure.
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

const request = (id: string, method: ReadMethod, params: readonly unknown[]): RpcRequest => ({ jsonrpc: "2.0", id, method, params });

/** A call object carries the target and the call data and nothing else: no sender, value, gas or fee. */
const call = (id: string, to: string, data: string, block: string): RpcRequest => request(id, "eth_call", [{ data, to }, block]);

function header(block: string): RpcRequest[] {
  return [request("chain", "eth_chainId", []), request("block", "eth_getBlockByNumber", [block, false])];
}

/** Stage one: what the account is and, where it answers the Safe read interface, its signers, rule and other control paths. */
export function accountPlan(subject: Subject): RpcRequest[] {
  const block = toQuantity(subject.block);
  const a = subject.account;
  const modulesPage = `${SELECTORS["getModulesPaginated(address,uint256)"]}${padAddress(SENTINEL)}${padUint(BigInt(LIMITS.modulePage))}`;
  return [
    ...header(block),
    request("finalized", "eth_getBlockByNumber", ["finalized", false]),
    request("code", "eth_getCode", [a, block]),
    request("txCount", "eth_getTransactionCount", [a, block]),
    request("singleton", "eth_getStorageAt", [a, SINGLETON_SLOT, block]),
    call("version", a, SELECTORS["VERSION()"], block),
    call("owners", a, SELECTORS["getOwners()"], block),
    call("threshold", a, SELECTORS["getThreshold()"], block),
    call("modules", a, modulesPage, block),
    request("guard", "eth_getStorageAt", [a, SLOTS["guard_manager.guard.address"], block]),
    request("moduleGuard", "eth_getStorageAt", [a, SLOTS["module_manager.module_guard.address"], block]),
    request("fallbackHandler", "eth_getStorageAt", [a, SLOTS["fallback_manager.handler.address"], block]),
  ];
}

/** Stage two: for each signer its code and transaction count, and for each other control path whether it has code. */
export function signersPlan(subject: Subject, signers: readonly string[], paths: readonly string[]): RpcRequest[] {
  const block = toQuantity(subject.block);
  const out = header(block);
  signers.forEach((s, i) => {
    out.push(request(`signer.${i}.code`, "eth_getCode", [s, block]));
    out.push(request(`signer.${i}.txCount`, "eth_getTransactionCount", [s, block]));
  });
  paths.forEach((p, i) => out.push(request(`path.${i}.code`, "eth_getCode", [p, block])));
  return out;
}

export const STAGES: readonly Stage[] = ["account", "signers"];
