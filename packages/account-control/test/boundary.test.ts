/**
 * The boundary of the account-control reader (T-ACB): its constants recomputed from their texts, the static rules
 * that keep it without network access, file writing or any method beyond the six reads, the command line, the
 * committed example package, and the documents. Every static rule has planted violations beside it. The static rules
 * are tripwires over the text of the sources; what the reader can emit is pinned by T-AC-03 and by the example.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DESIGNATION, DOES_NOT_ESTABLISH, EXIT, KEY_RULE_CHAINS, SELECTORS, SENTINEL, SLOTS, ZERO_ADDRESS } from "../src/core/vocabulary.ts";
import { keccak256 } from "./support/keccak.ts";
import { BLOCK, EXAMPLE_ACCOUNT, HASH, MARKER, SEL, SINGLETON, SLOT, exampleFiles } from "./support/world.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CORE = "packages/account-control/src/core";
const CLI = "scripts/account-control.ts";
const EXAMPLE = "packages/account-control/examples/safe-2-of-3";
const METHODS = ["eth_chainId", "eth_getBlockByNumber", "eth_getCode", "eth_getStorageAt", "eth_getTransactionCount", "eth_call"];
/** The example's manifest identity, held here and not taken from the package. */
const EXAMPLE_IDENTITY = "9cbd860641846c7aaaa7f6b6b9c6942ef2a5961a4a313b352f566d6c8f967983325d1ff7b3ea43cf2fd6bd2cd42540c61a0f49cba0da0f8fd25c3ff0d9a550e4";

const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");
const list = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const node = (args: readonly string[]): { status: number | null; stdout: string; stderr: string } => spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
const coreFiles = list(CORE);
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
/** Every module specifier a source names, however the statement is spaced: `from "x"`, a bare `import "x"`, `import("x")`. */
const specifiers = (text: string): string[] => [...code(text).matchAll(/\b(?:from|import)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!);

describe("T-ACB constants", () => {
  test("T-ACB-01 every selector and slot is the Keccak-256 of the text beside it, by an independent implementation with known answers", () => {
    assert.equal(keccak256(""), "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
    assert.equal(keccak256("abc"), "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
    assert.equal(keccak256("a".repeat(200)).length, 66, "an input longer than one block");
    for (const [signature, selector] of Object.entries(SELECTORS)) assert.equal(keccak256(signature).slice(0, 10), selector, signature);
    for (const [text, slot] of Object.entries(SLOTS)) assert.equal(keccak256(text), slot, text);
    assert.notEqual(keccak256("getOwners( )").slice(0, 10), SELECTORS["getOwners()"], "the check tells one text from another");
    assert.deepEqual(Object.values(SELECTORS), [SEL.owners, SEL.threshold, SEL.version, SEL.modules], "and they are the values the tests write out");
    assert.deepEqual(Object.values(SLOTS), [SLOT.guard, SLOT.moduleGuard, SLOT.fallbackHandler]);
    assert.deepEqual([SENTINEL, ZERO_ADDRESS], [MARKER, `0x${"0".repeat(40)}`]);
    assert.deepEqual(KEY_RULE_CHAINS, ["1", "11155111", "17000", "560048"]);
  });
});

describe("T-ACB static rules", () => {
  const SHARED = ["../../../mcp/src/canonical.ts", "../../../mcp/src/wallprint/strict-json.ts"];
  const FORBIDDEN_IN_CORE = /\bnode:|\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|process|globalThis|require|eval|setTimeout|setInterval|Function)\b|\bDate\.now\b|\bMath\.random\b|\bimport\s*\(/;
  const coreViolations = (text: string): string[] => [
    ...specifiers(text).filter((i) => !(SHARED.includes(i) || /^\.\/[a-z]+\.ts$/.test(i))).map((i) => `import ${i}`),
    ...(FORBIDDEN_IN_CORE.test(code(text)) ? [`forbidden name ${FORBIDDEN_IN_CORE.exec(code(text))![0]}`] : []),
  ];
  const CLI_IMPORTS = ["node:fs", "../packages/account-control/src/core/assess.ts", "../packages/account-control/src/core/vocabulary.ts"];
  const PROCESS_USES = /\bprocess\.(?:argv\.slice\(2\)|stdout\.isTTY\b|stdout\.on\("error"|stdout\.write\(|stderr\.write\(|exitCode\b)/g;
  const cliViolations = (text: string): string[] => {
    const c = code(text);
    return [
      ...specifiers(text).filter((i) => !CLI_IMPORTS.includes(i)).map((i) => `import ${i}`),
      ...(c.split("node:").length === 2 && c.includes('import { fstatSync, readFileSync, statSync } from "node:fs";') ? [] : ["one import of three reading names from node:fs, and no other built-in module"]),
      ...[...c.matchAll(/\b\w+Sync\b/g)].map((m) => m[0]).filter((n) => !["fstatSync", "readFileSync", "statSync"].includes(n)).map((n) => `file function ${n}`),
      ...(/\bprocess\b/.test(c.replace(PROCESS_USES, "")) ? ["process used beyond the arguments, the two streams and the exit code"] : []),
      ...(/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|require|eval|Function)\b|\bimport\s*\(/.test(c) ? ["forbidden name"] : []),
    ];
  };

  test("T-ACB-02 the core imports itself and the two shared readers only, and names no built-in module, network, clock, process or dynamic-code facility", () => {
    assert.deepEqual(coreFiles.map((f) => f.split("/").at(-1)).sort(), ["abi.ts", "assess.ts", "plan.ts", "read.ts", "vocabulary.ts"]);
    for (const f of coreFiles) assert.deepEqual(coreViolations(read(f)), [], f);
    const sample = read(`${CORE}/read.ts`);
    for (const planted of [
      'import { request } from "node:https";', 'import { request } from"node:https";', 'import "node:net";', 'const h = await import ("node:https");', 'import { x } from "../../../mcp/src/errors.ts";',
      "export const now = (): number => Date.now();", "export const get = (u: string): unknown => fetch(u);", 'export const m = process.getBuiltinModule("node:https");', "export const s = new WebSocket(u);",
    ]) assert.ok(coreViolations(`${sample}\n${planted}\n`).length > 0, planted);
  });

  test("T-ACB-03 the command line reads files and writes to its two streams; it writes no file, starts no program and opens no connection", () => {
    assert.deepEqual(cliViolations(read(CLI)), []);
    for (const planted of [
      'import { writeFileSync } from "node:fs";', 'import { openSync, writeSync } from "node:fs";', 'import { cpSync } from "node:fs";', 'import { connect } from "node:net";', 'import { spawn } from "node:child_process";',
      'void fetch("x");', 'const h = process.getBuiltinModule("node:https");', "const e = process.env;", "const s = new WebSocket(u);", 'const m = await import("node:https");',
    ]) assert.ok(cliViolations(`${read(CLI)}\n${planted}\n`).length > 0, planted);
  });

  test("T-ACB-04 no source spells a method name outside the six reads", () => {
    const named = (text: string): string[] => [...text.matchAll(/["'`]([a-z][a-z0-9]*_[A-Za-z][A-Za-z0-9]*)["'`]/g)].map((m) => m[1]!);
    const outside = (text: string): string[] => named(text).filter((m) => !METHODS.includes(m));
    for (const f of [...coreFiles, CLI]) assert.deepEqual(outside(read(f)), [], f);
    for (const planted of ['request(i, "eth_sendRawTransaction", [])', 'request(i, "anvil_setBalance", [])', "request(i, `personal_sign`, [])", "request(i, 'debug_traceCall', [])"]) assert.equal(outside(planted).length, 1, planted);
    assert.deepEqual([...new Set(named(read(`${CORE}/plan.ts`)))].sort(), [...METHODS].sort(), "the plans use every listed method and no other");
  });

  test("T-ACB-05 nothing that ships reaches this package", () => {
    for (const f of [...list("packages/mcp/src"), ...list("plugin")].filter((x) => /\.(?:ts|mjs|json|md)$/.test(x))) assert.ok(!read(f).includes("account-control"), f);
    assert.throws(() => read("packages/account-control/package.json"), "no package entry point");
  });
});

describe("T-ACB command line and example package", () => {
  const subjectArgs = ["--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", BLOCK.toString(10), "--block-hash", HASH];
  const at = (name: string): string => `${EXAMPLE}/${name}`;
  const responses = ["--account-responses", at("account.response.json"), "--signer-responses", at("signers.response.json")];

  test("T-ACB-06 the committed example is exactly what the synthetic chain and the reader produce, and nothing else is in it", () => {
    const expected = exampleFiles();
    for (const [name, text] of Object.entries(expected)) assert.equal(read(at(name)), text, name);
    assert.deepEqual(list(EXAMPLE).map((f) => f.split("/").at(-1)).sort(), [...Object.keys(expected), "MANIFEST.wwip.identity.txt", "MANIFEST.wwip.json", "SHA512SUMS"].sort());
    const report = JSON.parse(read(at("report.json"))) as { assessment: { value: string; counts: Record<string, string> }; structure: { implementation: { comparison: string } } };
    assert.deepEqual([report.assessment.value, report.assessment.counts["inferredExposed"], report.assessment.counts["required"], report.structure.implementation.comparison], ["THRESHOLD_MET_BY_INFERRED_EXPOSURE", "2", "2", "MATCH"]);
    const text = read(at("report.txt")).split("\n");
    assert.equal(text[0], `account ${EXAMPLE_ACCOUNT} on chain 1 at block 1000 (FINALIZED, state read by block hash)`);
    assert.equal(text[1], "structure THRESHOLD_SIGNERS, 2 of 3 required");
    assert.deepEqual(text.slice(2, 5), [`  signer 0x${"a".repeat(40)} EXPOSURE_INFERRED_FROM_STATE (TRANSACTION_COUNT_ABOVE_ZERO)`, `  signer 0x${"b".repeat(40)} TRANSACTION_COUNT_ZERO`, `  signer 0x${"c".repeat(40)} EXPOSURE_INFERRED_FROM_STATE (TRANSACTION_COUNT_ABOVE_ZERO)`]);
    assert.equal(text[5], "SIGNER_KEY_EXPOSURE THRESHOLD_MET_BY_INFERRED_EXPOSURE: 2 inferred from account state, 2 required");
    assert.equal(text[6], "evidence ACCOUNT_STATE_INFERENCE: no signature was read");
    assert.equal(text[7], "limitations KEY_EXISTENCE_ASSUMED OTHER_CHAINS_NOT_EXAMINED SIGNATURES_INSIDE_OTHER_TRANSACTIONS_NOT_EXAMINED TRANSPORT_FIDELITY_NOT_VERIFIED");
    assert.equal(text[8], `does not establish ${DOES_NOT_ESTABLISH.join(" ")}`);
    assert.deepEqual(text.slice(9), [DESIGNATION, ""]);
  });

  test("T-ACB-07 the command line reproduces the example byte for byte: both plans, the report and its text form", () => {
    const first = node([CLI, "plan", ...subjectArgs]);
    assert.deepEqual([first.status, first.stdout], [EXIT.OK, read(at("account.request.json"))]);
    const second = node([CLI, "plan", ...subjectArgs, "--account-responses", at("account.response.json")]);
    assert.deepEqual([second.status, second.stdout], [EXIT.OK, read(at("signers.request.json"))]);
    const assessed = node([CLI, "assess", ...subjectArgs, ...responses, "--expect-singleton", SINGLETON, "--json"]);
    assert.deepEqual([assessed.status, assessed.stdout, assessed.stderr], [EXIT.OK, read(at("report.json")), ""]);
    const text = node([CLI, "assess", ...subjectArgs, ...responses, "--expect-singleton", SINGLETON]);
    assert.deepEqual([text.status, text.stdout, text.stderr], [EXIT.OK, read(at("report.txt")), ""]);
  });

  test("T-ACB-08 usage errors, missing files and refused inputs each have their exit code and write no report", () => {
    for (const args of [[], ["send"], ["plan"], ["plan", ...subjectArgs, "--json"], ["plan", ...subjectArgs, "--chain", "1"], ["plan", "--chain", "01", "--account", EXAMPLE_ACCOUNT, "--block", "1"],
      ["plan", ...subjectArgs, "--expect-singleton", SINGLETON], ["plan", ...subjectArgs, "--account-responses", "--json"], ["assess", ...subjectArgs], ["assess", ...subjectArgs, ...responses, "--url", "x"],
      ["assess", ...subjectArgs, ...responses, "--expect-singleton", "0x12"], ["assess", ...subjectArgs, ...responses, "--json", "--json"],
      ["plan", "--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", "1000", "--block-hash", "0x12"], ["plan", "--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", "1000", "--block-hash", HASH, "--block-hash", HASH]]) {
      const run = node([CLI, ...args]);
      assert.deepEqual([run.status, run.stdout], [EXIT.USAGE, ""], args.join(" "));
    }
    assert.equal(node([CLI, "--help"]).status, EXIT.OK);
    assert.match(node([CLI, "--version"]).stdout, /^walletwall-account-control 0\.1\.0\n$/);
    const missing = node([CLI, "assess", ...subjectArgs, "--account-responses", at("absent.json"), "--signer-responses", at("signers.response.json")]);
    assert.deepEqual([missing.status, missing.stdout], [EXIT.NO_INPUT, ""]);
    const swapped = node([CLI, "assess", ...subjectArgs, "--account-responses", at("signers.response.json"), "--signer-responses", at("account.response.json")]);
    assert.deepEqual([swapped.status, swapped.stdout], [EXIT.REFUSED, ""]);
    assert.match(swapped.stderr, /^REFUSED RESPONSE_ID_UNEXPECTED \(account stage\)/);
    const otherAccount = node([CLI, "assess", "--chain", "1", "--account", `0x${"6".repeat(40)}`, "--block", "1000", ...responses]);
    assert.deepEqual([otherAccount.status, otherAccount.stdout, otherAccount.stderr.startsWith("REFUSED RESPONSE_ID_UNEXPECTED (account stage)")], [EXIT.REFUSED, "", true], "the example's answers are not answers about another account");
    const otherBlock = node([CLI, "assess", "--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", "999", ...responses]);
    assert.deepEqual([otherBlock.status, otherBlock.stdout], [EXIT.REFUSED, ""]);
  });

  test("T-ACB-09 the example is a WWIP 0.1 package: the offline verifier passes it against the identity held here and fails it against another", () => {
    const check = (identity: string): { status: number | null; result: { outcome: string; assurance: { case: string }; coverage: { complete: boolean } } } => {
      const run = node(["scripts/evidence-verify.ts", "check", "--manifest", at("MANIFEST.wwip.json"), "--root", EXAMPLE, "--expect-manifest", identity, "--json"]);
      return { status: run.status, result: JSON.parse(run.stdout) as { outcome: string; assurance: { case: string }; coverage: { complete: boolean } } };
    };
    const pass = check(EXAMPLE_IDENTITY);
    assert.deepEqual([pass.status, pass.result.outcome, pass.result.assurance.case, pass.result.coverage.complete], [0, "SUCCESS", "CM_COMPLETE_EXPECTED", true]);
    const other = check(`${EXAMPLE_IDENTITY.startsWith("0") ? "1" : "0"}${EXAMPLE_IDENTITY.slice(1)}`);
    assert.deepEqual([other.status, other.result.outcome], [1, "NEGATIVE"]);
  });

  test("T-ACB-10 a reader of standard output that has gone away is an output failure: exit 73 and no stack trace", async () => {
    const child = spawn(process.execPath, [CLI, "plan", ...subjectArgs], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.destroy();
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const status = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    assert.deepEqual([status, stderr], [EXIT.OUTPUT_FAILED, ""]);
  });

  test("T-ACB-13 a run whose output would be discarded is an output failure and not a success: the null device as standard output gives exit 73 and does nothing", () => {
    const discarded = (args: readonly string[]): { status: number | null; stderr: string } => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
    for (const args of [["plan", ...subjectArgs], ["assess", ...subjectArgs, ...responses, "--json"], ["assess", ...subjectArgs, "--account-responses", at("absent.json"), "--signer-responses", at("absent.json")], ["--version"], ["send"]]) {
      const run = discarded(args);
      assert.deepEqual([run.status, run.stderr], [EXIT.OUTPUT_FAILED, "account-control: standard output is closed or discards what is written; nothing was done\n"], args[0]);
    }
    assert.equal(node([CLI, "plan", ...subjectArgs]).status, EXIT.OK, "control: a pipe is a destination");
  });

  test("T-ACB-14 a hexadecimal block number is the same block, and the answers of a plan by number are not answers to a plan by hash", () => {
    const withoutHash = ["--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", "1000"];
    assert.equal(node([CLI, "plan", ...withoutHash, "--block-hash", HASH]).stdout, read(at("account.request.json")));
    assert.equal(node([CLI, "plan", "--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", "0x3e8", "--block-hash", HASH]).stdout, read(at("account.request.json")));
    const byNumber = node([CLI, "plan", ...withoutHash]);
    assert.equal(byNumber.status, EXIT.OK);
    assert.ok(byNumber.stdout.includes('"0x3e8"]') && !byNumber.stdout.includes("blockHash") && read(at("account.request.json")).includes(`{"blockHash":"${HASH}","requireCanonical":true}`));
    const mixed = node([CLI, "assess", ...withoutHash, ...responses]);
    assert.deepEqual([mixed.status, mixed.stdout, mixed.stderr.startsWith("REFUSED RESPONSE_ID_UNEXPECTED (account stage)")], [EXIT.REFUSED, "", true]);
  });
});

describe("T-ACB documents and synthetic inputs", () => {
  const readme = read("packages/account-control/README.md");

  test("T-ACB-11 the README carries the designation, every fixed non-claim, the six methods and both values, and promises no protection", () => {
    assert.ok(readme.includes("**Status: experimental, pre-release and unaudited.**"));
    for (const id of DOES_NOT_ESTABLISH) assert.ok(readme.includes(`\`${id}\``), id);
    for (const m of METHODS) assert.ok(readme.includes(`\`${m}\``), m);
    for (const v of ["THRESHOLD_MET_BY_INFERRED_EXPOSURE", "NOT_ESTABLISHED", "ADVERSARY_DERIVES_SECP256K1_PRIVATE_KEY_FROM_PUBLIC_KEY", "KEY_EXISTENCE_ASSUMED", "NO_CODE", "DELEGATED"]) assert.ok(readme.includes(v), v);
    assert.ok(readme.includes("There is no favourable value, on purpose."));
    assert.doesNotMatch(readme, /quantum[- ](?:safe|secure|proof|resistant)|post-quantum secur|guarantee|tamper-proof|risk[- ]free/i);
    assert.ok(readme.replace(/\s+/g, " ").includes("WalletWall is not affiliated with it"));
    assert.doesNotMatch(readme, /SINGLE_KEY|OUTGOING_TRANSACTION\b|SIGNATURE_EXPOSURE_OBSERVED|NO_OUTGOING_SIGNATURE_OBSERVED|THRESHOLD_MET_BY_EXPOSED_KEYS/, "names the reader no longer uses");
    for (const v of ["ACCOUNT_STATE_INFERENCE", "EXPOSURE_INFERRED_FROM_STATE", "TRANSACTION_COUNT_ZERO", "STATE_READS_PINNED_BY_NUMBER", "BLOCK_HASH", "requireCanonical"]) assert.ok(readme.includes(v), v);
    assert.ok(readme.includes("nothing here says that a\nsignature was observed or that a key exists"), "inference is kept apart from evidence of a signature");
    assert.equal(readme.split("`--expect-singleton` takes").length, 2, "said once");
    assert.ok(readme.replace(/\s+/g, " ").includes("It has no list or bulk mode, keeps nothing between runs, ranks nothing and publishes nothing."));
  });

  test("T-ACB-15 BOUNDARIES.md permits writing read-plan text and nothing more: every restriction it had is still there", () => {
    const boundaries = read("BOUNDARIES.md");
    for (const kept of [
      "| Custody; accepting or transmitting funds | No tool, no network, no key material. Manifest test fails if a tool name matches transfer/send/approve. |",
      "| Private-key or seed-phrase handling; signing | No crypto-signing code; skill instructs refusal; no tool accepts such fields (strict schemas). |",
      "| Broadcasting; transaction construction | No network, no RPC execution; no transaction schema exists.",
      "| Arbitrary RPC, HTTP fetch or SQL | The server imports no network or database module; lint and tests enforce it.",
      "| Writing files, persisting queries or caching wallets | The server imports no filesystem module;",
      "| Natural-person deanonymization or enrichment | No such data or tool;",
    ]) assert.ok(boundaries.includes(kept), kept);
    for (const added of [
      "Writing a request is not sending it: the caller sends the requests with their own tool to a node of their choosing, and no code in this repository sends one.",
      "names six read methods and no other: none submits, signs or constructs a transaction",
      "takes no endpoint address or credential, and imports no network module",
      "| Bulk targeting, address surveillance or public exposure rankings | The account-control reader takes one account per run from its caller",
    ]) assert.ok(boundaries.includes(added), added);
    assert.equal(boundaries.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| ---") && !l.startsWith("| Forbidden")).length, 16, "fifteen rows as before, and one added");
  });

  test("T-ACB-12 every address in the package is synthetic: one digit repeated, the list marker or zero", () => {
    const addresses = (text: string): string[] => [...text.matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)].map((m) => m[0].toLowerCase());
    const synthetic = (a: string): boolean => /^0x(.)\1{39}$/.test(a) || a === SENTINEL || a === ZERO_ADDRESS;
    let seen = 0;
    for (const f of list("packages/account-control").filter((x) => /\.(?:ts|json|md|txt)$/.test(x))) {
      for (const a of addresses(read(f))) {
        assert.ok(synthetic(a), `${f}: ${a}`);
        seen++;
      }
    }
    assert.ok(seen > 20, "the scan finds the addresses that are there");
    assert.ok(!synthetic(`0x${"0123456789abcdef".repeat(3).slice(0, 40)}`), "the scan tells an arbitrary address from a synthetic one");
  });
});
