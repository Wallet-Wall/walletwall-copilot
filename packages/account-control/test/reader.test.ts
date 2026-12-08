/**
 * The account-control reader (T-AC): strict decoding, the read plans, the structure two adapters read, the key rule,
 * the classification and every refusal. Each refusal and each unfavourable answer has a passing control beside it.
 * Interface constants, limits and ids are written out here and not taken from the code. All inputs are synthetic.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { address, decodeAddressArray, decodeAddressPage, decodeAddressWord, decodeAsciiString, decodeUint, hexData, quantity } from "../src/core/abi.ts";
import { runAssess, runPlan } from "../src/core/assess.ts";
import { accountPlan, signersPlan, type RpcRequest, type Subject } from "../src/core/plan.ts";
import { keyStatusOf } from "../src/core/read.ts";
import { DOES_NOT_ESTABLISH, EXIT, LIMITS, READ_METHODS } from "../src/core/vocabulary.ts";
import {
  BLOCK, FAIL, HASH, MARKER, MODULES_CALL, OTHER_HASH, SEL, SINGLETON, SLOT, addr, assessWorld, contract, delegated, editEntries, encAddressArray, eoa, report, respond, safeAccount, session, utf8, world,
  type Account, type Session, type World,
} from "./support/world.ts";

const SAFE = addr("5");
const [A, B, C] = [addr("a"), addr("b"), addr("c")];
const W = (n: number): string => n.toString(16).padStart(64, "0");
const AW = (a: string): string => a.slice(2).padStart(64, "0");
/** An id as the plans spell it: chain, block, the address read, the reading. */
const id = (s: Subject, a: string, name: string): string => `${s.chainId}/${s.block.toString(10)}${s.blockHash === null ? "" : `@${s.blockHash}`}/${a}/${name}`;
const METHODS = ["eth_chainId", "eth_getBlockByNumber", "eth_getCode", "eth_getStorageAt", "eth_getTransactionCount", "eth_call"];

/** A 2-of-3 Safe whose three signers have the given accounts. */
const safeWorld = (signers: readonly Account[], shape: Partial<Parameters<typeof safeAccount>[0]> = {}, over: Partial<World> = {}): World =>
  world({ [SAFE]: safeAccount({ owners: [A, B, C], threshold: 2n, ...shape }), [A]: signers[0]!, [B]: signers[1]!, [C]: signers[2]! }, over);
const ALL_EXPOSED = [eoa(4n), eoa(1n), eoa(9n)] as const;

describe("T-AC decoding is exact", () => {
  test("T-AC-01 golden vectors written out by hand decode; every near miss is refused", () => {
    const two = `0x${W(0x20)}${W(2)}${AW(A)}${AW(B)}`;
    assert.deepEqual(decodeAddressArray(two, 8), [A, B]);
    assert.deepEqual(decodeAddressArray(`0x${two.slice(2).toUpperCase()}`, 8), [A, B], "digits are folded, nothing else");
    assert.equal(decodeAddressArray(`0x${W(0x40)}${W(2)}${AW(A)}${AW(B)}`, 8), null, "offset");
    assert.equal(decodeAddressArray(`${two}${W(0)}`, 8), null, "trailing word");
    assert.equal(decodeAddressArray(`0x${W(0x20)}${W(3)}${AW(A)}${AW(B)}`, 8), null, "length above the data");
    assert.equal(decodeAddressArray(two, 1), null, "length above the limit");
    assert.equal(decodeAddressArray(`0x${W(0x20)}${W(1)}${"01".padEnd(24, "0")}${A.slice(2)}`, 8), null, "address padding");
    assert.equal(decodeAddressArray(two.slice(0, -1), 8), null, "odd length");
    assert.equal(decodeAddressArray("0x", 8), null);

    assert.equal(decodeUint(`0x${W(2)}`), 2n);
    assert.equal(decodeUint(`0x${W(2)}${W(0)}`), null);
    assert.equal(decodeAddressWord(`0x${AW(A)}`), A);
    assert.equal(decodeAddressWord(`0x${"ff".repeat(32)}`), null);
    assert.deepEqual(decodeAddressPage(`0x${W(0x40)}${AW(MARKER)}${W(1)}${AW(C)}`, 8), { addresses: [C], next: MARKER });
    assert.equal(decodeAddressPage(`0x${W(0x20)}${AW(MARKER)}${W(1)}${AW(C)}`, 8), null, "offset");

    const text = "312e332e30";
    assert.equal(decodeAsciiString(`0x${W(0x20)}${W(5)}${text.padEnd(64, "0")}`, 32), "1.3.0");
    assert.equal(decodeAsciiString(`0x${W(0x40)}${W(5)}${text.padEnd(64, "0")}`, 32), null, "offset");
    assert.equal(decodeAsciiString(`0x${W(0x20)}${W(5)}${text.padEnd(62, "0")}01`, 32), null, "padding");
    assert.equal(decodeAsciiString(`0x${W(0x20)}${W(5)}${"312e0a2e30".padEnd(64, "0")}`, 32), null, "control character");
    assert.equal(decodeAsciiString(`0x${W(0x20)}${W(5)}${text.padEnd(64, "0")}`, 4), null, "length above the limit");
  });

  test("T-AC-02 a quantity has one spelling and data has whole bytes; a number is never taken for either", () => {
    assert.equal(quantity("0x0"), 0n);
    assert.equal(quantity("0x1F"), 31n);
    for (const bad of ["0x", "0x00", "0x01", "0X7", "1", "", 1, null, undefined]) assert.equal(quantity(bad), null, String(bad));
    assert.equal(hexData("0x"), "0x");
    for (const bad of ["0x1", "0xzz", "0X00", "00", 0, null]) assert.equal(hexData(bad), null, String(bad));
    assert.equal(address(`0x${"A".repeat(40)}`), A);
    for (const bad of [`${A}00`, `0X${"a".repeat(40)}`, A.slice(0, -1)]) assert.equal(address(bad), null, bad);
  });
});

describe("T-AC plans", () => {
  const subject: Subject = { chainId: "1", account: SAFE, block: BLOCK, blockHash: null };
  const M = addr("1");
  const plans: RpcRequest[][] = [accountPlan(subject), signersPlan(subject, [A, B], [M, C, M])];

  test("T-AC-03 a plan holds the six read methods only, one block, call objects with a target and data and nothing else, and ids that name what is asked", () => {
    assert.deepEqual([...READ_METHODS], METHODS, "the list of methods is these six");
    for (const plan of plans) {
      assert.equal(new Set(plan.map((r) => r.id)).size, plan.length);
      for (const r of plan) {
        assert.ok(METHODS.includes(r.method), r.method);
        assert.equal(r.jsonrpc, "2.0");
        assert.ok(r.id.startsWith("1/1000/0x"), r.id);
        if (r.method === "eth_chainId") continue;
        const blockParam = r.method === "eth_getBlockByNumber" ? r.params[0] : r.params.at(-1);
        assert.ok(blockParam === "0x3e8" || (r.id.endsWith("/account.finalized") && blockParam === "finalized"), r.id);
        if (r.method === "eth_call") assert.deepEqual(Object.keys(r.params[0] as object).sort(), ["data", "to"]);
      }
    }
    const first = new Map(plans[0]!.map((r) => [r.id, r]));
    assert.deepEqual([...first.keys()], ["account.chain", "account.block", "account.finalized", "code", "txCount", "singleton", "version", "owners", "threshold", "modules", "guard", "moduleGuard", "fallbackHandler"].map((n) => id(subject, SAFE, n)));
    assert.deepEqual(first.get(id(subject, SAFE, "owners")), { jsonrpc: "2.0", id: `1/1000/${SAFE}/owners`, method: "eth_call", params: [{ data: SEL.owners, to: SAFE }, "0x3e8"] });
    assert.deepEqual(first.get(id(subject, SAFE, "threshold"))!.params, [{ data: SEL.threshold, to: SAFE }, "0x3e8"]);
    assert.deepEqual(first.get(id(subject, SAFE, "version"))!.params, [{ data: SEL.version, to: SAFE }, "0x3e8"]);
    assert.deepEqual(first.get(id(subject, SAFE, "modules"))!.params, [{ data: MODULES_CALL, to: SAFE }, "0x3e8"]);
    assert.deepEqual(first.get(id(subject, SAFE, "guard"))!.params, [SAFE, SLOT.guard, "0x3e8"]);
    assert.deepEqual(first.get(id(subject, SAFE, "moduleGuard"))!.params, [SAFE, SLOT.moduleGuard, "0x3e8"]);
    assert.deepEqual(first.get(id(subject, SAFE, "fallbackHandler"))!.params, [SAFE, SLOT.fallbackHandler, "0x3e8"]);
    assert.deepEqual(first.get(id(subject, SAFE, "singleton"))!.params, [SAFE, "0x0", "0x3e8"]);
    assert.deepEqual(first.get(id(subject, SAFE, "account.finalized"))!.params, ["finalized", false]);
    assert.deepEqual(plans[1]!.map((r) => r.id), [
      id(subject, SAFE, "signers.chain"), id(subject, SAFE, "signers.block"), id(subject, A, "signer.code"), id(subject, A, "signer.txCount"),
      id(subject, B, "signer.code"), id(subject, B, "signer.txCount"), id(subject, M, "path.code"), id(subject, C, "path.code"),
    ], "an address that is two paths is asked about once");
  });
});

describe("T-AC structure and classification", () => {
  test("T-AC-04 a 2-of-3 with every signer exposed meets the threshold; with one exposed it is not established", () => {
    const met = assessWorld(safeWorld(ALL_EXPOSED), SAFE);
    assert.deepEqual([met.structure.kind, met.structure.adapter], ["THRESHOLD_SIGNERS", "safe"]);
    assert.deepEqual(met.structure.signers.map((s) => [s.address, s.keyStatus, s.basis]), [A, B, C].map((a) => [a, "EXPOSURE_INFERRED_FROM_STATE", "TRANSACTION_COUNT_ABOVE_ZERO"]));
    assert.deepEqual(met.structure.signers.map((s) => s.outgoingTransactions), ["4", "1", "9"]);
    assert.equal(met.assessment.value, "THRESHOLD_MET_BY_INFERRED_EXPOSURE");
    assert.deepEqual(met.assessment.counts, { required: "2", signers: "3", inferredExposed: "3", countZero: "0", contractSigners: "0", notInferred: "0", notRead: "0" });
    assert.deepEqual(met.assessment.limitations, ["IMPLEMENTATION_NOT_COMPARED", "KEY_EXISTENCE_ASSUMED", "TRANSPORT_FIDELITY_NOT_VERIFIED"]);
    assert.deepEqual(met.assessment.doesNotEstablish, [...DOES_NOT_ESTABLISH]);
    assert.equal(DOES_NOT_ESTABLISH.length, 9);
    assert.equal(met.assessment.evidence, "ACCOUNT_STATE_INFERENCE");
    for (const n of ["N_DIRECT_SIGNATURE_EVIDENCE", "N_SIGNER_KEY_EXISTS"]) assert.ok(JSON.stringify(met.assessment.doesNotEstablish).includes(`"${n}"`), n);
    assert.doesNotMatch(JSON.stringify(met), /OBSERVED|EXPOSED_KEYS|"exposed"/, "no name says that a signature was seen or that a key exists");
    assert.equal(met.subject.finality, "FINALIZED");

    const one = assessWorld(safeWorld([eoa(4n), eoa(0n), eoa(0n)]), SAFE);
    assert.equal(one.assessment.value, "NOT_ESTABLISHED");
    assert.deepEqual([one.assessment.counts["inferredExposed"], one.assessment.counts["countZero"]], ["1", "2"]);
    for (const l of ["OTHER_CHAINS_NOT_EXAMINED", "SIGNATURES_INSIDE_OTHER_TRANSACTIONS_NOT_EXAMINED", "KEY_EXISTENCE_ASSUMED"]) assert.ok(one.assessment.limitations.includes(l), l);
  });

  test("T-AC-05 a delegated signer is exposed by its delegation; a contract signer is recorded and not counted", () => {
    const r = assessWorld(safeWorld([eoa(2n), delegated(addr("9")), contract()]), SAFE);
    assert.deepEqual(r.structure.signers.map((s) => [s.keyStatus, s.basis, s.code]), [
      ["EXPOSURE_INFERRED_FROM_STATE", "TRANSACTION_COUNT_ABOVE_ZERO", "NONE"], ["EXPOSURE_INFERRED_FROM_STATE", "EIP7702_DELEGATION", "DELEGATION"], ["CONTRACT_SIGNER", null, "CONTRACT"],
    ]);
    assert.equal(r.assessment.value, "THRESHOLD_MET_BY_INFERRED_EXPOSURE");
    assert.ok(r.assessment.limitations.includes("CONTRACT_SIGNER_NOT_READ"));
    const below = assessWorld(safeWorld([eoa(2n), contract(), contract()]), SAFE);
    assert.equal(below.assessment.value, "NOT_ESTABLISHED", "two contract signers never count as exposed");
    const noAssumption = assessWorld(safeWorld([delegated(addr("9")), delegated(addr("9")), contract()]), SAFE);
    assert.deepEqual([noAssumption.assessment.value, noAssumption.assessment.limitations.includes("KEY_EXISTENCE_ASSUMED")], ["THRESHOLD_MET_BY_INFERRED_EXPOSURE", false], "a delegation is itself a signature by the key");
  });

  test("T-AC-06 modules, guards and a fallback handler are other control paths, each named as a limitation; what could not be read is said", () => {
    const [M, G, MG, F] = [addr("1"), addr("2"), addr("3"), addr("4")];
    const w = safeWorld(ALL_EXPOSED, { modules: [M], guard: G, moduleGuard: MG, fallbackHandler: F });
    w.accounts[M] = contract();
    const r = assessWorld(w, SAFE);
    assert.deepEqual(r.structure.otherPaths, [
      { kind: "MODULE", address: M, code: "CONTRACT" }, { kind: "GUARD", address: G, code: "NONE" }, { kind: "MODULE_GUARD", address: MG, code: "NONE" }, { kind: "FALLBACK_HANDLER", address: F, code: "NONE" },
    ]);
    for (const l of ["MODULES_PRESENT", "GUARD_PRESENT", "MODULE_GUARD_PRESENT", "FALLBACK_HANDLER_PRESENT"]) assert.ok(r.assessment.limitations.includes(l), l);
    assert.deepEqual([r.structure.moduleList, r.assessment.limitations.includes("CONTROL_PATH_NOT_READ"), r.assessment.limitations.includes("CONTROL_SLOT_NOT_READ")], ["COMPLETE", false, false]);

    const more = assessWorld(safeWorld(ALL_EXPOSED, { modules: [M], modulesNext: M }), SAFE);
    assert.deepEqual([more.structure.moduleList, more.assessment.limitations.includes("MODULE_LIST_INCOMPLETE")], ["INCOMPLETE", true]);
    for (const [name, shape] of [["no answer", null], ["a module twice", { modules: [M, M] }], ["the list marker as a module", { modules: [MARKER] }], ["fifty-one modules", { modules: Array.from({ length: 51 }, (_, i) => `0x${(i + 16).toString(16).padStart(40, "0")}`) }]] as const) {
      const unread = safeWorld(ALL_EXPOSED, shape ?? {});
      if (shape === null) unread.accounts[SAFE]!.calls![MODULES_CALL] = FAIL;
      const u = assessWorld(unread, SAFE);
      assert.deepEqual([u.structure.moduleList, u.assessment.limitations.includes("MODULES_NOT_READ"), u.structure.otherPaths.length], ["NOT_READ", true, 0], name);
    }
    const twice = session(safeWorld(ALL_EXPOSED, { modules: [M], guard: M }), SAFE);
    assert.equal((JSON.parse(twice.signersRequest) as RpcRequest[]).filter((q) => q.id.endsWith("/path.code")).length, 1);
    assert.deepEqual(report(twice).structure.otherPaths.map((p) => p.kind), ["MODULE", "GUARD"]);

    const pathUnread = safeWorld(ALL_EXPOSED, { modules: [M] });
    pathUnread.accounts[M] = { code: FAIL };
    const p = assessWorld(pathUnread, SAFE);
    assert.deepEqual([p.structure.otherPaths[0]!.code, p.assessment.limitations.includes("CONTROL_PATH_NOT_READ")], ["NOT_READ", true]);
    const slotUnread = safeWorld(ALL_EXPOSED);
    slotUnread.accounts[SAFE]!.storage![SLOT.guard] = "0x01";
    const s = assessWorld(slotUnread, SAFE);
    assert.deepEqual([s.structure.slotsNotRead, s.assessment.limitations.includes("CONTROL_SLOT_NOT_READ")], [["guard"], true]);
  });

  test("T-AC-07 an address without code is one presumed signer with a rule of one; a delegated address names its delegate", () => {
    const sent = assessWorld(world({ [A]: eoa(5n) }), A);
    assert.deepEqual([sent.structure.kind, sent.structure.adapter, sent.structure.required, sent.structure.signers.length, sent.assessment.value], ["NO_CODE", "address", "1", 1, "THRESHOLD_MET_BY_INFERRED_EXPOSURE"]);
    assert.equal(sent.structure.implementation, null);
    assert.ok(sent.assessment.limitations.includes("KEY_EXISTENCE_ASSUMED"));
    const quiet = assessWorld(world({ [A]: eoa(0n) }), A);
    assert.deepEqual([quiet.structure.signers[0]!.keyStatus, quiet.assessment.value], ["TRANSACTION_COUNT_ZERO", "NOT_ESTABLISHED"]);
    const d = assessWorld(world({ [A]: delegated(addr("9")) }), A);
    assert.equal(d.structure.kind, "DELEGATED");
    assert.deepEqual(d.structure.otherPaths, [{ kind: "DELEGATE", address: addr("9"), code: "NONE" }]);
    assert.equal(d.assessment.value, "THRESHOLD_MET_BY_INFERRED_EXPOSURE");
    assert.ok(d.assessment.limitations.includes("DELEGATE_PRESENT") && !d.assessment.limitations.includes("KEY_EXISTENCE_ASSUMED"));

    const long = assessWorld(world({ [A]: { code: `0xef0100${"d1".repeat(21)}`, txCount: 1n } }), A);
    assert.equal(long.structure.kind, "UNRECOGNIZED_CONTRACT", "only code of exactly 23 bytes is a delegation");
    const toZero = assessWorld(world({ [A]: delegated(addr("0")) }), A);
    assert.deepEqual([toZero.structure.kind, toZero.assessment.value], ["NOT_READ", "NOT_ESTABLISHED"], "a delegation to the zero address cannot be on chain");
    const neverCounted = assessWorld(world({ [A]: delegated(addr("9"), 0n) }), A);
    assert.deepEqual([neverCounted.structure.signers[0]!.keyStatus, neverCounted.assessment.value], ["NOT_READ", "NOT_ESTABLISHED"], "a delegation needs a count of at least one");
  });

  test("T-AC-08 a contract that does not answer consistently is not recognized, whatever part is wrong", () => {
    assert.equal(assessWorld(safeWorld(ALL_EXPOSED), SAFE).structure.kind, "THRESHOLD_SIGNERS", "control");
    const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `0x${(i + 16).toString(16).padStart(40, "0")}`);
    const cases: [string, Partial<Parameters<typeof safeAccount>[0]>][] = [
      ["threshold zero", { threshold: 0n }], ["threshold above the signers", { threshold: 4n }], ["a signer twice", { owners: [A, A, C] }],
      ["the list marker as a signer", { owners: [A, MARKER, C] }], ["the zero address as a signer", { owners: [A, addr("0"), C] }], ["no signer", { owners: [], threshold: 1n }],
      ["a version that is not text", { version: "1.3\n" }], ["a version of 33 bytes", { version: "1".repeat(33) }], ["257 signers", { owners: many(257), threshold: 1n }],
    ];
    for (const [name, shape] of cases) {
      const r = assessWorld(safeWorld(ALL_EXPOSED, shape), SAFE);
      assert.deepEqual([r.structure.kind, r.assessment.value, r.structure.signers.length, r.structure.required, r.assessment.counts["required"]], ["UNRECOGNIZED_CONTRACT", "NOT_ESTABLISHED", 0, null, null], name);
      assert.ok(r.assessment.limitations.includes("CONTRACT_NOT_RECOGNIZED"), name);
    }
    assert.equal(assessWorld(safeWorld(ALL_EXPOSED, { owners: many(256), threshold: 1n, version: "1".repeat(32) }), SAFE).structure.signers.length, 256, "the limits themselves are admitted");
    assert.equal(assessWorld(world({ [SAFE]: contract() }), SAFE).structure.kind, "UNRECOGNIZED_CONTRACT");
    const unread = assessWorld(world({ [SAFE]: { code: FAIL } }), SAFE);
    assert.deepEqual([unread.structure.kind, unread.assessment.value, unread.assessment.counts["required"]], ["NOT_READ", "NOT_ESTABLISHED", null]);
    assert.ok(unread.assessment.limitations.includes("STRUCTURE_NOT_READ"));
  });

  test("T-AC-09 outside the chains the key rule is defined on, the structure is read and no key status is inferred", () => {
    for (const chain of ["1", "11155111", "17000", "560048"]) assert.equal(keyStatusOf(chain, "NONE", 1n).keyStatus, "EXPOSURE_INFERRED_FROM_STATE", chain);
    const r = assessWorld(safeWorld([eoa(4n), delegated(addr("9")), contract()], {}, { chainId: 10n }), SAFE);
    assert.equal(r.structure.kind, "THRESHOLD_SIGNERS");
    assert.deepEqual(r.structure.signers.map((s) => s.keyStatus), ["NOT_INFERRED", "NOT_INFERRED", "CONTRACT_SIGNER"], "neither a count nor a delegation is read as exposure there");
    assert.equal(r.assessment.value, "NOT_ESTABLISHED");
    assert.ok(r.assessment.limitations.includes("KEY_RULE_NOT_DEFINED_FOR_CHAIN") && !r.assessment.limitations.includes("KEY_EXISTENCE_ASSUMED"));
    assert.ok(!assessWorld(safeWorld(ALL_EXPOSED), SAFE).assessment.limitations.includes("KEY_RULE_NOT_DEFINED_FOR_CHAIN"), "control");
  });

  test("T-AC-10 a reading without a value is never read as zero, and a reading that cannot be true is not read", () => {
    const r = assessWorld(safeWorld([eoa(4n), { code: "0x", txCount: FAIL }, eoa(0n)]), SAFE);
    assert.deepEqual(r.structure.signers.map((s) => s.keyStatus), ["EXPOSURE_INFERRED_FROM_STATE", "NOT_READ", "TRANSACTION_COUNT_ZERO"]);
    assert.equal(r.assessment.value, "NOT_ESTABLISHED");
    assert.ok(r.assessment.limitations.includes("SIGNER_NOT_READ"));

    const s = session(safeWorld(ALL_EXPOSED), SAFE);
    const sid = (a: string, name: string): string => id(s.subject, a, name);
    assert.equal(r.readings.signers[sid(B, "signer.txCount")], "ERROR");
    const dropped = editEntries(s.signersResponse, (e) => e.filter((x) => x["id"] !== sid(B, "signer.txCount") && x["id"] !== sid(C, "signer.code")));
    const d = report({ ...s, signersResponse: dropped });
    assert.deepEqual(d.structure.signers.map((x) => x.keyStatus), ["EXPOSURE_INFERRED_FROM_STATE", "NOT_READ", "NOT_READ"]);
    assert.deepEqual([d.readings.signers[sid(B, "signer.txCount")], d.assessment.value], ["NO_RESULT", "NOT_ESTABLISHED"]);
    const nulled = editEntries(s.signersResponse, (e) => e.map((x) => (x["id"] === sid(A, "signer.code") ? { ...x, result: null } : x)));
    const n = report({ ...s, signersResponse: nulled });
    assert.deepEqual([n.readings.signers[sid(A, "signer.code")], n.structure.signers[0]!.keyStatus], ["NO_RESULT", "NOT_READ"], "a null answer is no result");
    assert.equal(keyStatusOf("1", "NONE", null).keyStatus, "NOT_READ");

    const max = 18446744073709551615n;
    assert.equal(keyStatusOf("1", "NONE", max).keyStatus, "EXPOSURE_INFERRED_FROM_STATE");
    assert.equal(keyStatusOf("1", "NONE", max + 1n).keyStatus, "NOT_READ", "no account has a count above the protocol's maximum");
    assert.equal(assessWorld(safeWorld([eoa(4n), eoa(max + 1n), eoa(0n)]), SAFE).assessment.value, "NOT_ESTABLISHED");
    for (const spelling of ["0X7", "0x07", 7]) {
      const odd = report({ ...s, signersResponse: editEntries(s.signersResponse, (e) => e.map((x) => (x["id"] === sid(B, "signer.txCount") ? { ...x, result: spelling } : x))) });
      assert.equal(odd.structure.signers[1]!.keyStatus, "NOT_READ", String(spelling));
    }
  });

  test("T-AC-11 finality is what the node reported for the block; a malformed answer is unknown; another block at the same height is refused", () => {
    const f = (over: Partial<World>): { finality: string; limitations: string[] } => {
      const r = assessWorld(safeWorld(ALL_EXPOSED, {}, over), SAFE);
      return { finality: r.subject.finality, limitations: r.assessment.limitations };
    };
    assert.equal(f({ finalized: BLOCK }).finality, "FINALIZED");
    assert.equal(f({ finalized: BLOCK + 1n }).finality, "FINALIZED");
    assert.deepEqual([f({ finalized: BLOCK - 1n }).finality, f({ finalized: BLOCK - 1n }).limitations.includes("BLOCK_NOT_FINALIZED")], ["UNFINALIZED", true]);
    assert.deepEqual([f({ finalized: null }).finality, f({ finalized: null }).limitations.includes("FINALITY_NOT_READ")], ["UNKNOWN_FINALITY", true]);

    const s = session(safeWorld(ALL_EXPOSED), SAFE);
    const withFinalized = (result: unknown): Session => ({ ...s, accountResponse: editEntries(s.accountResponse, (e) => e.map((x) => (x["id"] === id(s.subject, SAFE, "account.finalized") ? { ...x, result } : x))) });
    for (const [name, result] of [["no hash", { number: "0x4b0", timestamp: "0x1" }], ["a short hash", { number: "0x4b0", hash: "0xf1f1", timestamp: "0x1" }], ["a number that is no quantity", { number: "0x04b0", hash: OTHER_HASH, timestamp: "0x1" }], ["a string", "0x4b0"]] as const) {
      assert.equal(report(withFinalized(result)).subject.finality, "UNKNOWN_FINALITY", name);
    }
    assert.throws(() => session(safeWorld(ALL_EXPOSED, {}, { finalized: BLOCK, finalizedHash: OTHER_HASH }), SAFE), /REFUSED BLOCK_HASH_MISMATCH \(account stage\)/);
    const forked = runAssess(s.subject, utf8(withFinalized({ number: "0x3e8", hash: OTHER_HASH, timestamp: "0x1" }).accountResponse), utf8(s.signersResponse), null, true);
    assert.deepEqual([forked.exit, forked.stdout], [EXIT.REFUSED, ""]);
  });

  test("T-AC-12 an expected implementation holds only on a match; one that fails is never passed over", () => {
    const w = safeWorld(ALL_EXPOSED);
    const match = assessWorld(w, SAFE, {}, SINGLETON);
    assert.deepEqual([match.structure.implementation!.comparison, match.assessment.value], ["MATCH", "THRESHOLD_MET_BY_INFERRED_EXPOSURE"]);
    assert.ok(!match.assessment.limitations.includes("IMPLEMENTATION_NOT_COMPARED"));
    const other = assessWorld(w, SAFE, {}, addr("7"));
    assert.deepEqual([other.structure.implementation!.comparison, other.assessment.value], ["DIFFERENT", "NOT_ESTABLISHED"]);
    assert.ok(other.assessment.limitations.includes("IMPLEMENTATION_DIFFERS_FROM_EXPECTED"));
    const unread = safeWorld(ALL_EXPOSED);
    unread.accounts[SAFE]!.storage!["0x0"] = "0x01";
    const nr = assessWorld(unread, SAFE, {}, SINGLETON);
    assert.deepEqual([nr.structure.implementation!.comparison, nr.assessment.value, nr.structure.slotsNotRead], ["NOT_READ", "NOT_ESTABLISHED", ["singleton"]]);
    assert.ok(nr.assessment.limitations.includes("CONTROL_SLOT_NOT_READ"));
    const none = assessWorld(safeWorld(ALL_EXPOSED, { singleton: addr("0") }), SAFE, {}, addr("0"));
    assert.deepEqual([none.structure.implementation!.comparison, none.structure.implementation!.singleton, none.assessment.value], ["DIFFERENT", null, "NOT_ESTABLISHED"], "a slot read as zero is read, and matches nothing");
    assert.equal(assessWorld(world({ [A]: eoa(5n) }), A, {}, SINGLETON).assessment.value, "NOT_ESTABLISHED", "an address without code has no implementation to match");
  });

  test("T-AC-13 the value is met exactly when the exposed signers reach the rule, over every small configuration", () => {
    const kinds: [Account, boolean][] = [[eoa(1n), true], [eoa(0n), false], [contract(), false], [{ code: "0x", txCount: FAIL }, false], [delegated(addr("9")), true]];
    const owners = [addr("a"), addr("b"), addr("c"), addr("d")];
    let cases = 0;
    for (let n = 1; n <= 4; n++) {
      for (let combo = 0; combo < kinds.length ** n; combo++) {
        const picked = Array.from({ length: n }, (_, i) => kinds[Math.floor(combo / kinds.length ** i) % kinds.length]!);
        const exposed = picked.filter(([, e]) => e).length;
        const accounts: Record<string, Account> = Object.fromEntries(picked.map(([a], i) => [owners[i]!, a]));
        for (let k = 1; k <= n; k++) {
          accounts[SAFE] = safeAccount({ owners: owners.slice(0, n), threshold: BigInt(k) });
          const r = assessWorld(world(accounts), SAFE);
          assert.equal(r.assessment.value, exposed >= k ? "THRESHOLD_MET_BY_INFERRED_EXPOSURE" : "NOT_ESTABLISHED", `${n} signers, combination ${combo}, ${k} required`);
          assert.equal(r.assessment.counts["inferredExposed"], String(exposed));
          cases++;
        }
      }
    }
    assert.equal(cases, 5 + 2 * 25 + 3 * 125 + 4 * 625);
  });
});

describe("T-AC refusals", () => {
  const BOM = String.fromCharCode(0xfeff);
  const good = session(safeWorld(ALL_EXPOSED), SAFE);
  const gid = (a: string, name: string): string => id(good.subject, a, name);
  const assessBytes = (s: Session, accountBytes?: Uint8Array, signerBytes?: Uint8Array): { exit: number; stdout: string; stderr: string } =>
    runAssess(s.subject, accountBytes ?? utf8(s.accountResponse), signerBytes ?? utf8(s.signersResponse), null, true);
  const editAccount = (edit: (e: Record<string, unknown>[]) => unknown): Uint8Array => utf8(editEntries(good.accountResponse, edit));
  const editSigners = (edit: (e: Record<string, unknown>[]) => unknown): Uint8Array => utf8(editEntries(good.signersResponse, edit));
  const withResult = (entryId: string, change: (result: Record<string, unknown>) => unknown) => (e: Record<string, unknown>[]): unknown => e.map((x) => (x["id"] === entryId ? { ...x, result: change(x["result"] as Record<string, unknown>) } : x));
  const refusedWith = (run: { exit: number; stdout: string; stderr: string }, code: string, stage?: string): void => {
    assert.deepEqual([run.exit, run.stdout], [EXIT.REFUSED, ""], code);
    assert.ok(run.stderr.startsWith(`REFUSED ${code} (${stage ?? ""}`), `${code}: ${run.stderr}`);
  };

  test("T-AC-14 control: the untouched session is assessed", () => {
    assert.equal(assessBytes(good).exit, EXIT.OK);
  });

  test("T-AC-15 a file that is not one well-formed batch of answers to the plan is refused whole", () => {
    refusedWith(assessBytes(good, utf8("not json")), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, utf8(`{"jsonrpc":"2.0","id":"${gid(SAFE, "account.chain")}","result":"0x1"}`)), "RESPONSES_NOT_A_BATCH");
    refusedWith(assessBytes(good, utf8(`${BOM}${good.accountResponse}`)), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, Uint8Array.of(0x5b, 0xff, 0x5d)), "RESPONSES_NOT_UTF8");
    refusedWith(assessBytes(good, utf8('[{"jsonrpc":"2.0","id":"a","id":"b","result":"0x1"}]')), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, new Uint8Array(4194305)), "RESPONSES_TOO_LARGE");
    refusedWith(assessBytes(good, new Uint8Array(4194304)), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, editAccount((e) => [...e, e[0]!])), "RESPONSE_ID_DUPLICATE");
    refusedWith(assessBytes(good, editAccount((e) => [...e, { jsonrpc: "2.0", id: "extra", result: "0x1" }])), "RESPONSE_ID_UNEXPECTED");
    refusedWith(assessBytes(good, editAccount((e) => [{ ...e[0]!, id: 1 }, ...e.slice(1)])), "RESPONSE_ID_UNEXPECTED");
    refusedWith(assessBytes(good, editAccount((e) => [{ ...e[0]!, error: {} }, ...e.slice(1)])), "RESPONSE_MALFORMED");
    refusedWith(assessBytes(good, editAccount((e) => [{ jsonrpc: "2.0", id: e[0]!["id"] }, ...e.slice(1)])), "RESPONSE_MALFORMED");
    refusedWith(assessBytes(good, editAccount((e) => [{ ...e[0]!, jsonrpc: "1.0" }, ...e.slice(1)])), "RESPONSE_MALFORMED");
  });

  test("T-AC-16 answers from another chain, another block or another fork are refused, at either stage", () => {
    const w = safeWorld(ALL_EXPOSED);
    const otherChain = utf8(respond({ ...w, chainId: 5n }, accountPlan(good.subject)));
    refusedWith(runPlan(good.subject, otherChain), "CHAIN_ID_MISMATCH", "account");
    refusedWith(assessBytes(good, otherChain), "CHAIN_ID_MISMATCH", "account");
    refusedWith(assessBytes(good, undefined, utf8(respond({ ...w, chainId: 5n }, JSON.parse(good.signersRequest) as RpcRequest[]))), "CHAIN_ID_MISMATCH", "signers");
    refusedWith(assessBytes(good, editAccount((e) => e.filter((x) => x["id"] !== gid(SAFE, "account.chain")))), "CHAIN_NOT_READ", "account");
    refusedWith(assessBytes(good, undefined, editSigners((e) => e.filter((x) => x["id"] !== gid(SAFE, "signers.chain")))), "CHAIN_NOT_READ", "signers");
    refusedWith(assessBytes(good, editAccount((e) => e.filter((x) => x["id"] !== gid(SAFE, "account.block")))), "BLOCK_NOT_READ", "account");
    refusedWith(assessBytes(good, editAccount(withResult(gid(SAFE, "account.block"), (r) => ({ ...r, number: "0x3e9" })))), "BLOCK_NUMBER_MISMATCH", "account");
    refusedWith(assessBytes(good, undefined, editSigners(withResult(gid(SAFE, "signers.block"), (r) => ({ ...r, number: "0x3e9" })))), "BLOCK_NUMBER_MISMATCH", "signers");
    refusedWith(assessBytes(good, editAccount(withResult(gid(SAFE, "account.block"), (r) => ({ ...r, hash: "0xb1b1" })))), "BLOCK_NOT_READ", "account");
    refusedWith(assessBytes(good, editAccount(withResult(gid(SAFE, "account.block"), (r) => ({ number: r["number"], hash: r["hash"] })))), "BLOCK_NOT_READ", "account");
    refusedWith(assessBytes(good, undefined, utf8(respond({ ...w, hash: OTHER_HASH }, JSON.parse(good.signersRequest) as RpcRequest[]))), "BLOCK_HASH_MISMATCH", "signers");
    const byNumber = session(w, SAFE, { blockHash: null });
    refusedWith(assessBytes(byNumber, undefined, utf8(session({ ...w, hash: OTHER_HASH }, SAFE, { blockHash: null }).signersResponse)), "BLOCK_HASH_MISMATCH", "signers");
    refusedWith(assessBytes(good, undefined, editSigners(withResult(gid(SAFE, "signers.block"), (r) => ({ ...r, hash: `${HASH.slice(0, -1)}2` })))), "BLOCK_HASH_MISMATCH", "signers");
    refusedWith(runPlan(good.subject, utf8("[]")), "CHAIN_NOT_READ", "account");
  });

  test("T-AC-17 the order of the answers changes nothing", () => {
    const reversed = (text: string): Uint8Array => utf8(JSON.stringify((JSON.parse(text) as unknown[]).reverse()));
    const a = runAssess(good.subject, utf8(good.accountResponse), utf8(good.signersResponse), null, true);
    const b = runAssess(good.subject, reversed(good.accountResponse), reversed(good.signersResponse), null, true);
    assert.equal(a.exit, EXIT.OK);
    assert.equal(b.stdout, a.stdout);
    assert.equal(runPlan(good.subject, reversed(good.accountResponse)).stdout, good.signersRequest);
  });

  test("T-AC-18 answers are bound to their questions: files taken for another account, block, chain or set of signers are refused", () => {
    const other = addr("6");
    const asOther: Subject = { ...good.subject, account: other };
    refusedWith(runAssess(asOther, utf8(good.accountResponse), utf8(good.signersResponse), null, true), "RESPONSE_ID_UNEXPECTED", "account");
    refusedWith(runAssess({ ...good.subject, block: BLOCK + 1n }, utf8(good.accountResponse), utf8(good.signersResponse), null, true), "RESPONSE_ID_UNEXPECTED", "account");
    refusedWith(runAssess({ ...good.subject, chainId: "11155111" }, utf8(good.accountResponse), utf8(good.signersResponse), null, true), "RESPONSE_ID_UNEXPECTED", "account");

    const D = addr("d");
    const sameCount = session(world({ [SAFE]: safeAccount({ owners: [A, B, D], threshold: 2n }), [A]: eoa(0n), [B]: eoa(0n), [D]: eoa(0n) }), SAFE);
    assert.equal(assessBytes(sameCount).exit, EXIT.OK, "control");
    refusedWith(assessBytes(sameCount, undefined, utf8(good.signersResponse)), "RESPONSE_ID_UNEXPECTED", "signers");
    const sameSigners = session(world({ [other]: safeAccount({ owners: [A, B, C], threshold: 2n }), [A]: eoa(0n), [B]: eoa(0n), [C]: eoa(0n) }), other);
    assert.equal(assessBytes(sameSigners).exit, EXIT.OK, "control");
    refusedWith(assessBytes(sameSigners, undefined, utf8(good.signersResponse)), "RESPONSE_ID_UNEXPECTED", "signers");

    assert.deepEqual((JSON.parse(good.signersRequest) as RpcRequest[]).map((r) => r.id), [
      gid(SAFE, "signers.chain"), gid(SAFE, "signers.block"), gid(A, "signer.code"), gid(A, "signer.txCount"), gid(B, "signer.code"), gid(B, "signer.txCount"), gid(C, "signer.code"), gid(C, "signer.txCount"),
    ]);
    assert.ok(good.accountResponse.includes(encAddressArray([A, B, C])));
  });

  test("T-AC-19 the limits are these", () => {
    assert.deepEqual(LIMITS, { responseBytes: 4194304, jsonDepth: 12, signers: 256, modulePage: 50, hexChars: 262144, versionBytes: 32 });
    const deep = (n: number): string => `${"[".repeat(n)}${"]".repeat(n)}`;
    refusedWith(assessBytes(good, utf8(deep(13))), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, utf8(deep(12))), "RESPONSE_MALFORMED");
    assert.equal(hexData(`0x${"0".repeat(262144)}`)?.length, 262146);
    assert.equal(hexData(`0x${"0".repeat(262146)}`), null);
  });

  test("T-AC-20 state reads are pinned to one block by its hash when the caller gives it; by number the report says so; nothing falls back silently", () => {
    const hashed: Subject = { chainId: "1", account: SAFE, block: BLOCK, blockHash: HASH };
    const at = { blockHash: HASH, requireCanonical: true };
    const hid = (a: string, name: string): string => `1/1000@${HASH}/${a}/${name}`;
    const first = new Map(accountPlan(hashed).map((r) => [r.id, r]));
    assert.deepEqual(first.get(hid(SAFE, "owners"))!.params, [{ data: SEL.owners, to: SAFE }, at]);
    assert.deepEqual(first.get(hid(SAFE, "code"))!.params, [SAFE, at]);
    assert.deepEqual(first.get(hid(SAFE, "txCount"))!.params, [SAFE, at]);
    assert.deepEqual(first.get(hid(SAFE, "guard"))!.params, [SAFE, SLOT.guard, at]);
    assert.deepEqual(first.get(hid(SAFE, "account.block"))!.params, ["0x3e8", false], "the header is asked for by number, to see which block the node has at that height");
    assert.deepEqual(first.get(hid(SAFE, "account.finalized"))!.params, ["finalized", false]);
    for (const r of [...first.values(), ...signersPlan(hashed, [A], [B])]) {
      if (r.method !== "eth_chainId" && r.method !== "eth_getBlockByNumber") assert.deepEqual(r.params.at(-1), at, r.id);
    }

    const pinned = report(good);
    assert.deepEqual([good.subject.blockHash, pinned.subject.blockPinning, pinned.assessment.limitations.includes("STATE_READS_PINNED_BY_NUMBER")], [HASH, "BLOCK_HASH", false]);
    const byNumber = session(safeWorld(ALL_EXPOSED), SAFE, { blockHash: null });
    const n = report(byNumber);
    assert.deepEqual([n.subject.blockPinning, n.assessment.limitations.includes("STATE_READS_PINNED_BY_NUMBER"), n.assessment.value], ["BLOCK_NUMBER", true, "THRESHOLD_MET_BY_INFERRED_EXPOSURE"]);

    refusedWith(assessBytes(good, utf8(byNumber.accountResponse), utf8(byNumber.signersResponse)), "RESPONSE_ID_UNEXPECTED", "account");
    refusedWith(assessBytes(byNumber, utf8(good.accountResponse), utf8(good.signersResponse)), "RESPONSE_ID_UNEXPECTED", "account");
    refusedWith(assessBytes(good, utf8(respond({ ...safeWorld(ALL_EXPOSED), hash: OTHER_HASH }, accountPlan(good.subject)))), "BLOCK_HASH_MISMATCH", "account");

    const unsupported = assessWorld(safeWorld(ALL_EXPOSED, {}, { hashPinning: false }), SAFE);
    assert.deepEqual([unsupported.structure.kind, unsupported.assessment.value, unsupported.subject.blockPinning], ["NOT_READ", "NOT_ESTABLISHED", "BLOCK_HASH"], "a node that does not answer hash-pinned reads gives no reading, not a reading by number");
    const fallback = assessWorld(safeWorld(ALL_EXPOSED, {}, { hashPinning: false }), SAFE, { blockHash: null });
    assert.deepEqual([fallback.assessment.value, fallback.assessment.limitations.includes("STATE_READS_PINNED_BY_NUMBER")], ["THRESHOLD_MET_BY_INFERRED_EXPOSURE", true], "the caller may read the same node by number, and the report then says so");
  });
});
