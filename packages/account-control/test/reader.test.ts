/**
 * The account-control reader (T-AC): strict decoding, the read plans, the structure two adapters read, the key rule,
 * the classification and every refusal. Each refusal and each unfavourable answer has a passing control beside it.
 * All inputs are synthetic.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { address, decodeAddressArray, decodeAddressPage, decodeAddressWord, decodeAsciiString, decodeUint, hexData, quantity } from "../src/core/abi.ts";
import { runAssess, runPlan } from "../src/core/assess.ts";
import { accountPlan, signersPlan, type RpcRequest } from "../src/core/plan.ts";
import { keyStatusOf } from "../src/core/read.ts";
import { DOES_NOT_ESTABLISH, EXIT, LIMITS, READ_METHODS, SENTINEL } from "../src/core/vocabulary.ts";
import { BLOCK, FAIL, SINGLETON, addr, assessWorld, contract, delegated, encAddressArray, eoa, report, respond, safeAccount, session, utf8, world, type Account, type Session, type World } from "./support/world.ts";

const SAFE = addr("5");
const [A, B, C] = [addr("a"), addr("b"), addr("c")];
const W = (n: number): string => n.toString(16).padStart(64, "0");
const AW = (a: string): string => a.slice(2).padStart(64, "0");

/** A 2-of-3 Safe whose three signers have the given accounts. */
const safeWorld = (signers: readonly Account[], shape: Partial<Parameters<typeof safeAccount>[0]> = {}, over: Partial<World> = {}): World =>
  world({ [SAFE]: safeAccount({ owners: [A, B, C], threshold: 2n, ...shape }), [A]: signers[0]!, [B]: signers[1]!, [C]: signers[2]! }, over);
const ALL_EXPOSED = [eoa(4n), eoa(1n), eoa(9n)] as const;

describe("T-AC decoding is exact", () => {
  test("T-AC-01 golden vectors written out by hand decode; every near miss is refused", () => {
    const two = `0x${W(0x20)}${W(2)}${AW(A)}${AW(B)}`;
    assert.deepEqual(decodeAddressArray(two, 8), [A, B]);
    assert.deepEqual(decodeAddressArray(two.toUpperCase().replace("0X", "0x"), 8), [A, B], "upper case is folded, nothing else");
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
    assert.deepEqual(decodeAddressPage(`0x${W(0x40)}${AW(SENTINEL)}${W(1)}${AW(C)}`, 8), { addresses: [C], next: SENTINEL });
    assert.equal(decodeAddressPage(`0x${W(0x20)}${AW(SENTINEL)}${W(1)}${AW(C)}`, 8), null);

    const version = `0x${W(0x20)}${W(5)}${"312e332e30".padEnd(64, "0")}`;
    assert.equal(decodeAsciiString(version, 32), "1.3.0");
    assert.equal(decodeAsciiString(`0x${W(0x20)}${W(5)}${"312e332e30".padEnd(62, "0")}01`, 32), null, "padding");
    assert.equal(decodeAsciiString(`0x${W(0x20)}${W(5)}${"312e0a2e30".padEnd(64, "0")}`, 32), null, "control character");
    assert.equal(decodeAsciiString(version, 4), null, "length above the limit");
  });

  test("T-AC-02 a quantity has one spelling and data has whole bytes; a number is never taken for either", () => {
    assert.equal(quantity("0x0"), 0n);
    assert.equal(quantity("0x1F"), 31n);
    for (const bad of ["0x", "0x00", "0x01", "1", "", 1, null, undefined]) assert.equal(quantity(bad), null, String(bad));
    assert.equal(hexData("0x"), "0x");
    for (const bad of ["0x1", "0xzz", "00", 0, null]) assert.equal(hexData(bad), null, String(bad));
    assert.equal(address(A.toUpperCase().replace("0X", "0x")), A);
    assert.equal(address(`${A}00`), null);
  });
});

describe("T-AC plans", () => {
  const subject = { chainId: "1", account: SAFE, block: BLOCK };
  const plans: RpcRequest[][] = [accountPlan(subject), signersPlan(subject, [A, B], [C])];

  test("T-AC-03 a plan holds read methods only, unique ids, one block, and call objects with a target and data and nothing else", () => {
    for (const plan of plans) {
      assert.equal(new Set(plan.map((r) => r.id)).size, plan.length);
      for (const r of plan) {
        assert.ok((READ_METHODS as readonly string[]).includes(r.method), r.method);
        assert.equal(r.jsonrpc, "2.0");
        if (r.method === "eth_chainId") continue;
        const blockParam = r.method === "eth_getBlockByNumber" ? r.params[0] : r.params.at(-1);
        assert.ok(blockParam === "0x3e8" || (r.id === "finalized" && blockParam === "finalized"), r.id);
        if (r.method === "eth_call") assert.deepEqual(Object.keys(r.params[0] as object).sort(), ["data", "to"]);
      }
    }
    assert.deepEqual(plans[1]!.map((r) => r.id), ["chain", "block", "signer.0.code", "signer.0.txCount", "signer.1.code", "signer.1.txCount", "path.0.code"]);
    assert.equal(runPlan(subject, null).stdout, runPlan(subject, null).stdout);
  });
});

describe("T-AC structure and classification", () => {
  test("T-AC-04 a 2-of-3 with every signer exposed meets the threshold; with one exposed it is not established", () => {
    const met = assessWorld(safeWorld(ALL_EXPOSED), SAFE);
    assert.equal(met.structure.kind, "THRESHOLD_SIGNERS");
    assert.equal(met.structure.adapter, "safe");
    assert.deepEqual(met.structure.signers.map((s) => [s.address, s.keyStatus, s.basis]), [A, B, C].map((a) => [a, "SIGNATURE_EXPOSURE_OBSERVED", "OUTGOING_TRANSACTION"]));
    assert.equal(met.assessment.value, "THRESHOLD_MET_BY_EXPOSED_KEYS");
    assert.deepEqual(met.assessment.counts, { required: "2", signers: "3", exposed: "3", notObserved: "0", contractSigners: "0", notInferred: "0", notRead: "0" });
    assert.deepEqual(met.assessment.limitations, ["IMPLEMENTATION_NOT_COMPARED", "TRANSPORT_FIDELITY_NOT_VERIFIED"]);
    assert.deepEqual(met.assessment.doesNotEstablish, [...DOES_NOT_ESTABLISH]);
    assert.equal(met.subject.finality, "FINALIZED");

    const one = assessWorld(safeWorld([eoa(4n), eoa(0n), eoa(0n)]), SAFE);
    assert.equal(one.assessment.value, "NOT_ESTABLISHED");
    assert.equal(one.assessment.counts["exposed"], "1");
    assert.equal(one.assessment.counts["notObserved"], "2");
    for (const l of ["OTHER_CHAINS_NOT_EXAMINED", "SIGNATURES_INSIDE_OTHER_TRANSACTIONS_NOT_EXAMINED"]) assert.ok(one.assessment.limitations.includes(l), l);
  });

  test("T-AC-05 a delegated signer is exposed by its delegation; a contract signer is recorded and not counted", () => {
    const r = assessWorld(safeWorld([eoa(2n), delegated(addr("9")), contract()]), SAFE);
    assert.deepEqual(r.structure.signers.map((s) => [s.keyStatus, s.basis, s.code]), [
      ["SIGNATURE_EXPOSURE_OBSERVED", "OUTGOING_TRANSACTION", "NONE"], ["SIGNATURE_EXPOSURE_OBSERVED", "EIP7702_DELEGATION", "DELEGATION"], ["CONTRACT_SIGNER", null, "CONTRACT"],
    ]);
    assert.equal(r.assessment.value, "THRESHOLD_MET_BY_EXPOSED_KEYS");
    assert.ok(r.assessment.limitations.includes("CONTRACT_SIGNER_NOT_READ"));
    const below = assessWorld(safeWorld([eoa(2n), contract(), contract()]), SAFE);
    assert.equal(below.assessment.value, "NOT_ESTABLISHED", "two contract signers never count as exposed");
  });

  test("T-AC-06 modules, guards and a fallback handler are listed as other control paths and named as limitations", () => {
    const [M, G, MG, F] = [addr("1"), addr("2"), addr("3"), addr("4")];
    const w = safeWorld(ALL_EXPOSED, { modules: [M], guard: G, moduleGuard: MG, fallbackHandler: F });
    w.accounts[M] = contract();
    const r = assessWorld(w, SAFE);
    assert.deepEqual(r.structure.otherPaths, [
      { kind: "MODULE", address: M, code: "CONTRACT" }, { kind: "GUARD", address: G, code: "NONE" }, { kind: "MODULE_GUARD", address: MG, code: "NONE" }, { kind: "FALLBACK_HANDLER", address: F, code: "NONE" },
    ]);
    for (const l of ["MODULES_PRESENT", "GUARD_PRESENT", "MODULE_GUARD_PRESENT"]) assert.ok(r.assessment.limitations.includes(l), l);
    assert.equal(r.structure.moduleList, "COMPLETE");
    assert.equal(assessWorld(safeWorld(ALL_EXPOSED, { modules: [M], modulesNext: M }), SAFE).structure.moduleList, "INCOMPLETE");
    assert.ok(assessWorld(safeWorld(ALL_EXPOSED, { modules: [M], modulesNext: M }), SAFE).assessment.limitations.includes("MODULE_LIST_INCOMPLETE"));
    const unread = safeWorld(ALL_EXPOSED);
    unread.accounts[SAFE]!.calls!["0xcc2f8452"] = FAIL;
    assert.ok(assessWorld(unread, SAFE).assessment.limitations.includes("MODULES_NOT_READ"));
  });

  test("T-AC-07 an account without code is one signer with a rule of one; a delegated account names its delegate", () => {
    const sent = assessWorld(world({ [A]: eoa(5n) }), A);
    assert.equal(sent.structure.kind, "SINGLE_KEY");
    assert.deepEqual([sent.structure.required, sent.structure.signers.length, sent.assessment.value], ["1", 1, "THRESHOLD_MET_BY_EXPOSED_KEYS"]);
    assert.equal(sent.structure.implementation, null);
    const quiet = assessWorld(world({ [A]: eoa(0n) }), A);
    assert.deepEqual([quiet.structure.signers[0]!.keyStatus, quiet.assessment.value], ["NO_OUTGOING_SIGNATURE_OBSERVED", "NOT_ESTABLISHED"]);
    const d = assessWorld(world({ [A]: delegated(addr("9")) }), A);
    assert.equal(d.structure.kind, "DELEGATED_SINGLE_KEY");
    assert.deepEqual(d.structure.otherPaths, [{ kind: "DELEGATE", address: addr("9"), code: "NONE" }]);
    assert.equal(d.assessment.value, "THRESHOLD_MET_BY_EXPOSED_KEYS");
    assert.ok(d.assessment.limitations.includes("DELEGATE_PRESENT"));
    const long = assessWorld(world({ [A]: { code: `0xef0100${"d1".repeat(21)}`, txCount: 1n } }), A);
    assert.equal(long.structure.kind, "UNRECOGNIZED_CONTRACT", "only code of exactly 23 bytes is a delegation");
  });

  test("T-AC-08 a contract that does not answer consistently is not recognized, whatever part is wrong", () => {
    assert.equal(assessWorld(safeWorld(ALL_EXPOSED), SAFE).structure.kind, "THRESHOLD_SIGNERS", "control");
    const cases: [string, Partial<Parameters<typeof safeAccount>[0]>][] = [
      ["threshold zero", { threshold: 0n }], ["threshold above the signers", { threshold: 4n }], ["a signer twice", { owners: [A, A, C] }],
      ["the list marker as a signer", { owners: [A, SENTINEL, C] }], ["the zero address as a signer", { owners: [A, addr("0"), C] }], ["no signer", { owners: [], threshold: 1n }],
      ["a version that is not text", { version: "1.3\n" }],
    ];
    for (const [name, shape] of cases) {
      const r = assessWorld(safeWorld(ALL_EXPOSED, shape), SAFE);
      assert.deepEqual([r.structure.kind, r.assessment.value, r.structure.signers.length], ["UNRECOGNIZED_CONTRACT", "NOT_ESTABLISHED", 0], name);
      assert.ok(r.assessment.limitations.includes("CONTRACT_NOT_RECOGNIZED"), name);
    }
    const bare = assessWorld(world({ [SAFE]: contract() }), SAFE);
    assert.equal(bare.structure.kind, "UNRECOGNIZED_CONTRACT");
    const unread = assessWorld(world({ [SAFE]: { code: FAIL } }), SAFE);
    assert.deepEqual([unread.structure.kind, unread.assessment.value], ["NOT_READ", "NOT_ESTABLISHED"]);
    assert.ok(unread.assessment.limitations.includes("STRUCTURE_NOT_READ"));
  });

  test("T-AC-09 outside the chains the key rule is defined on, the structure is read and no key status is inferred", () => {
    for (const chain of ["1", "11155111"]) assert.equal(keyStatusOf(chain, "NONE", 1n).keyStatus, "SIGNATURE_EXPOSURE_OBSERVED", chain);
    const r = assessWorld(safeWorld(ALL_EXPOSED, {}, { chainId: 10n }), SAFE);
    assert.equal(r.structure.kind, "THRESHOLD_SIGNERS");
    assert.deepEqual(r.structure.signers.map((s) => s.keyStatus), ["NOT_INFERRED", "NOT_INFERRED", "NOT_INFERRED"]);
    assert.equal(r.assessment.value, "NOT_ESTABLISHED");
    assert.ok(r.assessment.limitations.includes("KEY_RULE_NOT_DEFINED_FOR_CHAIN"));
    assert.equal(keyStatusOf("10", "CONTRACT", 1n).keyStatus, "CONTRACT_SIGNER");
  });

  test("T-AC-10 a reading without a value is never read as zero: a signer that could not be read is NOT_READ", () => {
    const failing = safeWorld([eoa(4n), { code: "0x", txCount: FAIL }, eoa(0n)]);
    const r = assessWorld(failing, SAFE);
    assert.deepEqual(r.structure.signers.map((s) => s.keyStatus), ["SIGNATURE_EXPOSURE_OBSERVED", "NOT_READ", "NO_OUTGOING_SIGNATURE_OBSERVED"]);
    assert.equal(r.assessment.value, "NOT_ESTABLISHED");
    assert.ok(r.assessment.limitations.includes("SIGNER_NOT_READ"));
    assert.equal(r.readings.signers["signer.1.txCount"], "ERROR");

    const s = session(safeWorld(ALL_EXPOSED), SAFE);
    const dropped = JSON.stringify((JSON.parse(s.signersResponse) as { id: string }[]).filter((e) => e.id !== "signer.1.txCount" && e.id !== "signer.2.code"));
    const d = report({ ...s, signersResponse: dropped });
    assert.deepEqual(d.structure.signers.map((x) => x.keyStatus), ["SIGNATURE_EXPOSURE_OBSERVED", "NOT_READ", "NOT_READ"]);
    assert.deepEqual([d.readings.signers["signer.1.txCount"], d.assessment.value], ["NO_RESULT", "NOT_ESTABLISHED"]);
    assert.equal(keyStatusOf("1", "NONE", null).keyStatus, "NOT_READ");
    const nulled = JSON.stringify((JSON.parse(s.signersResponse) as { id: string }[]).map((e) => (e.id === "signer.0.code" ? { ...e, result: null } : e)));
    const n = report({ ...s, signersResponse: nulled });
    assert.deepEqual([n.readings.signers["signer.0.code"], n.structure.signers[0]!.keyStatus], ["NO_RESULT", "NOT_READ"], "a null answer is no result");
  });

  test("T-AC-11 finality is what the node reported for the block, and an unknown answer is unknown", () => {
    const f = (finalized: bigint | null): { finality: string; limitations: string[] } => {
      const r = assessWorld(safeWorld(ALL_EXPOSED, {}, { finalized }), SAFE);
      return { finality: r.subject.finality, limitations: r.assessment.limitations };
    };
    assert.equal(f(BLOCK).finality, "FINALIZED");
    assert.deepEqual([f(BLOCK - 1n).finality, f(BLOCK - 1n).limitations.includes("BLOCK_NOT_FINALIZED")], ["UNFINALIZED", true]);
    assert.deepEqual([f(null).finality, f(null).limitations.includes("FINALITY_NOT_READ")], ["UNKNOWN_FINALITY", true]);
  });

  test("T-AC-12 an expected implementation holds only on a match; one that fails is never passed over", () => {
    const w = safeWorld(ALL_EXPOSED);
    const match = assessWorld(w, SAFE, {}, SINGLETON);
    assert.deepEqual([match.structure.implementation!.comparison, match.assessment.value], ["MATCH", "THRESHOLD_MET_BY_EXPOSED_KEYS"]);
    assert.ok(!match.assessment.limitations.includes("IMPLEMENTATION_NOT_COMPARED"));
    const other = assessWorld(w, SAFE, {}, addr("7"));
    assert.deepEqual([other.structure.implementation!.comparison, other.assessment.value], ["DIFFERENT", "NOT_ESTABLISHED"]);
    assert.ok(other.assessment.limitations.includes("IMPLEMENTATION_DIFFERS_FROM_EXPECTED"));
    const unread = safeWorld(ALL_EXPOSED);
    unread.accounts[SAFE]!.storage!["0x0"] = "0x01";
    const nr = assessWorld(unread, SAFE, {}, SINGLETON);
    assert.deepEqual([nr.structure.implementation!.comparison, nr.assessment.value], ["NOT_READ", "NOT_ESTABLISHED"]);
    assert.ok(nr.assessment.limitations.includes("CONTROL_SLOT_NOT_READ"));
    assert.equal(assessWorld(world({ [A]: eoa(5n) }), A, {}, SINGLETON).assessment.value, "NOT_ESTABLISHED", "an account without code has no implementation to match");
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
          assert.equal(r.assessment.value, exposed >= k ? "THRESHOLD_MET_BY_EXPOSED_KEYS" : "NOT_ESTABLISHED", `${n} signers, combination ${combo}, ${k} required`);
          assert.equal(r.assessment.counts["exposed"], String(exposed));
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
  const assessBytes = (s: Session, accountBytes?: Uint8Array, signerBytes?: Uint8Array): { exit: number; stderr: string } =>
    runAssess(s.subject, accountBytes ?? utf8(s.accountResponse), signerBytes ?? utf8(s.signersResponse), null, true);
  const editAccount = (edit: (e: Record<string, unknown>[]) => unknown): string => JSON.stringify(edit(JSON.parse(good.accountResponse) as Record<string, unknown>[]));
  const refusedWith = (run: { exit: number; stderr: string }, code: string): void => {
    assert.equal(run.exit, EXIT.REFUSED, code);
    assert.ok(run.stderr.startsWith(`REFUSED ${code} `), `${code}: ${run.stderr}`);
  };

  test("T-AC-14 control: the untouched session is assessed", () => {
    assert.equal(assessBytes(good).exit, EXIT.OK);
  });

  test("T-AC-15 a file that is not one well-formed batch of answers to the plan is refused whole", () => {
    refusedWith(assessBytes(good, utf8("not json")), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, utf8('{"jsonrpc":"2.0","id":"chain","result":"0x1"}')), "RESPONSES_NOT_A_BATCH");
    refusedWith(assessBytes(good, utf8(`${BOM}${good.accountResponse}`)), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, Uint8Array.of(0x5b, 0xff, 0x5d)), "RESPONSES_NOT_UTF8");
    refusedWith(assessBytes(good, utf8('[{"jsonrpc":"2.0","id":"chain","id":"block","result":"0x1"}]')), "RESPONSES_NOT_JSON");
    refusedWith(assessBytes(good, new Uint8Array(LIMITS.responseBytes + 1)), "RESPONSES_TOO_LARGE");
    refusedWith(assessBytes(good, utf8(editAccount((e) => [...e, e[0]!]))), "RESPONSE_ID_DUPLICATE");
    refusedWith(assessBytes(good, utf8(editAccount((e) => [...e, { jsonrpc: "2.0", id: "extra", result: "0x1" }]))), "RESPONSE_ID_UNEXPECTED");
    refusedWith(assessBytes(good, utf8(editAccount((e) => [{ ...e[0]!, id: 1 }, ...e.slice(1)]))), "RESPONSE_ID_UNEXPECTED");
    refusedWith(assessBytes(good, utf8(editAccount((e) => [{ ...e[0]!, error: {} }, ...e.slice(1)]))), "RESPONSE_MALFORMED");
    refusedWith(assessBytes(good, utf8(editAccount((e) => [{ jsonrpc: "2.0", id: "chain" }, ...e.slice(1)]))), "RESPONSE_MALFORMED");
    refusedWith(assessBytes(good, utf8(editAccount((e) => [{ ...e[0]!, jsonrpc: "1.0" }, ...e.slice(1)]))), "RESPONSE_MALFORMED");
  });

  test("T-AC-16 answers from another chain, another block or another fork are refused", () => {
    const w = safeWorld(ALL_EXPOSED);
    const otherChain = utf8(respond({ ...w, chainId: 5n }, accountPlan(good.subject)));
    refusedWith(runPlan(good.subject, otherChain), "CHAIN_ID_MISMATCH");
    refusedWith(assessBytes(good, otherChain), "CHAIN_ID_MISMATCH");
    refusedWith(assessBytes(good, utf8(editAccount((e) => e.filter((x) => x["id"] !== "chain")))), "CHAIN_NOT_READ");
    refusedWith(assessBytes(good, utf8(editAccount((e) => e.filter((x) => x["id"] !== "block")))), "BLOCK_NOT_READ");
    const moved = editAccount((e) => e.map((x) => (x["id"] === "block" ? { ...x, result: { ...(x["result"] as object), number: "0x3e9" } } : x)));
    refusedWith(assessBytes(good, utf8(moved)), "BLOCK_NUMBER_MISMATCH");
    const fork = session({ ...w, hash: `0x${"c2".repeat(32)}` }, SAFE);
    const mixed = assessBytes(good, undefined, utf8(fork.signersResponse));
    refusedWith(mixed, "BLOCK_HASH_MISMATCH");
    assert.ok(mixed.stderr.includes("(signers stage)"));
    refusedWith(runPlan(good.subject, utf8("[]")), "CHAIN_NOT_READ");
  });

  test("T-AC-17 the order of the answers changes nothing", () => {
    const reversed = (text: string): Uint8Array => utf8(JSON.stringify((JSON.parse(text) as unknown[]).reverse()));
    const a = runAssess(good.subject, utf8(good.accountResponse), utf8(good.signersResponse), null, true);
    const b = runAssess(good.subject, reversed(good.accountResponse), reversed(good.signersResponse), null, true);
    assert.equal(a.exit, EXIT.OK);
    assert.equal(b.stdout, a.stdout);
    assert.equal(runPlan(good.subject, reversed(good.accountResponse)).stdout, good.signersRequest);
  });

  test("T-AC-18 the second plan asks about exactly the signers and paths the first stage showed, and answers to another plan are refused", () => {
    const ids = (JSON.parse(good.signersRequest) as RpcRequest[]).map((r) => r.id);
    assert.deepEqual(ids, ["chain", "block", "signer.0.code", "signer.0.txCount", "signer.1.code", "signer.1.txCount", "signer.2.code", "signer.2.txCount"]);
    const smaller = session(world({ [SAFE]: safeAccount({ owners: [A, B], threshold: 1n }), [A]: eoa(1n), [B]: eoa(1n) }), SAFE);
    assert.equal(assessBytes(smaller).exit, EXIT.OK, "control");
    refusedWith(assessBytes(smaller, undefined, utf8(good.signersResponse)), "RESPONSE_ID_UNEXPECTED");
    assert.equal(respond(safeWorld(ALL_EXPOSED), accountPlan(good.subject)), good.accountResponse);
    assert.ok(good.accountResponse.includes(encAddressArray([A, B, C])));
  });
});
