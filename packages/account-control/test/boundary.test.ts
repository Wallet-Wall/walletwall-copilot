/**
 * The boundary of the account-control reader (T-ACB): its constants recomputed from their texts, the static rules
 * that keep it without network access, file writing or any method beyond the six reads, the command line, the
 * committed example package, and the documents. Every static rule has a planted violation beside it.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { DESIGNATION, DOES_NOT_ESTABLISH, EXIT, KEY_RULE_CHAINS, READ_METHODS, SELECTORS, SENTINEL, SLOTS, ZERO_ADDRESS } from "../src/core/vocabulary.ts";
import { keccak256 } from "./support/keccak.ts";
import { BLOCK, EXAMPLE_ACCOUNT, SINGLETON, exampleFiles } from "./support/world.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CORE = "packages/account-control/src/core";
const CLI = "scripts/account-control.ts";
const EXAMPLE = "packages/account-control/examples/safe-2-of-3";
/** The example's manifest identity, held here and not taken from the package. */
const EXAMPLE_IDENTITY = "4c3514a97dd488b7d17eb12216783026376e7b69aa27809404245dc529578cf9e95aee33d3d05f3cb72f0077c7999a68be6bbf07aa41835988016b22f11bd92f";

const read = (p: string): string => readFileSync(join(ROOT, p), "utf8");
const list = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const node = (args: readonly string[]): { status: number | null; stdout: string; stderr: string } => spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
const coreFiles = list(CORE);
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const importsOf = (text: string): string[] => [...code(text).matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+["']([^"']+)["']/gm)].map((m) => m[1]!);

describe("T-ACB constants", () => {
  test("T-ACB-01 every selector and slot is the Keccak-256 of the text beside it, by an independent implementation with known answers", () => {
    assert.equal(keccak256(""), "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
    assert.equal(keccak256("abc"), "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
    assert.equal(keccak256("a".repeat(200)).length, 66, "an input longer than one block");
    for (const [signature, selector] of Object.entries(SELECTORS)) assert.equal(keccak256(signature).slice(0, 10), selector, signature);
    for (const [text, slot] of Object.entries(SLOTS)) assert.equal(keccak256(text), slot, text);
    assert.notEqual(keccak256("getOwners( )").slice(0, 10), SELECTORS["getOwners()"], "the check tells one text from another");
    assert.deepEqual(KEY_RULE_CHAINS, ["1", "11155111", "17000", "560048"]);
  });
});

describe("T-ACB static rules", () => {
  const SHARED = ["../../../mcp/src/canonical.ts", "../../../mcp/src/wallprint/strict-json.ts"];
  const FORBIDDEN_IN_CORE = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|process|globalThis|require|eval|setTimeout|setInterval)\b|\bDate\.now\b|\bMath\.random\b|\bnew Function\b|\bimport\(/;
  const coreViolations = (text: string): string[] => [
    ...importsOf(text).filter((i) => !(SHARED.includes(i) || /^\.\/[a-z]+\.ts$/.test(i))).map((i) => `import ${i}`),
    ...(FORBIDDEN_IN_CORE.test(code(text)) ? [`forbidden name ${FORBIDDEN_IN_CORE.exec(code(text))![0]}`] : []),
  ];
  const cliViolations = (text: string): string[] => [
    ...importsOf(text).filter((i) => !["node:fs", "../packages/account-control/src/core/assess.ts", "../packages/account-control/src/core/vocabulary.ts"].includes(i)).map((i) => `import ${i}`),
    ...(/import \{ readFileSync, statSync \} from "node:fs";/.test(text) ? [] : ["node:fs names"]),
    ...(/\b(?:fetch|writeFile\w*|appendFile\w*|createWriteStream|unlink\w*|rm\w*Sync|rename\w*|mkdir\w*|copyFile\w*|child_process|spawn\w*|exec\w*)\b|\bimport\(/.test(code(text)) ? ["forbidden name"] : []),
  ];

  test("T-ACB-02 the core imports itself and the two shared readers only, and names no network, clock, process or dynamic-code facility", () => {
    assert.deepEqual(coreFiles.map((f) => f.split("/").at(-1)).sort(), ["abi.ts", "assess.ts", "plan.ts", "read.ts", "vocabulary.ts"]);
    for (const f of coreFiles) assert.deepEqual(coreViolations(read(f)), [], f);
    const sample = read(`${CORE}/read.ts`);
    assert.ok(coreViolations(`import { request } from "node:https";\n${sample}`).length > 0, "planted import");
    assert.ok(coreViolations(`${sample}\nexport const now = (): number => Date.now();`).length > 0, "planted clock read");
    assert.ok(coreViolations(`${sample}\nexport const get = (u: string): unknown => fetch(u);`).length > 0, "planted request");
  });

  test("T-ACB-03 the command line reads files and writes to standard output; it writes no file, starts no program and opens no connection", () => {
    assert.deepEqual(cliViolations(read(CLI)), []);
    assert.ok(cliViolations(`${read(CLI)}\nimport { writeFileSync } from "node:fs";`).length > 0, "planted write import");
    assert.ok(cliViolations(`${read(CLI)}\nvoid fetch("x");`).length > 0, "planted request");
    assert.ok(cliViolations(`import { connect } from "node:net";\n${read(CLI)}`).length > 0, "planted socket import");
  });

  test("T-ACB-04 no source names a JSON-RPC method outside the six reads", () => {
    const methods = (text: string): string[] => [...text.matchAll(/\b(?:eth|personal|wallet|debug|admin|engine|net|web3|txpool|trace)_[A-Za-z0-9]+\b/g)].map((m) => m[0]);
    const outside = (text: string): string[] => methods(text).filter((m) => !(READ_METHODS as readonly string[]).includes(m));
    for (const f of [...coreFiles, CLI]) assert.deepEqual(outside(read(f)), [], f);
    assert.deepEqual(outside('request("x", "eth_sendRawTransaction", [])'), ["eth_sendRawTransaction"], "planted method");
    assert.deepEqual([...new Set(methods(read(`${CORE}/plan.ts`)))].sort(), [...READ_METHODS].sort(), "the plans use every listed method and no other");
  });

  test("T-ACB-05 nothing that ships reaches this package", () => {
    for (const f of [...list("packages/mcp/src"), ...list("plugin")].filter((x) => /\.(?:ts|mjs|json|md)$/.test(x))) assert.ok(!read(f).includes("account-control"), f);
    assert.throws(() => read("packages/account-control/package.json"), "no package entry point");
  });
});

describe("T-ACB command line and example package", () => {
  const subjectArgs = ["--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", BLOCK.toString(10)];
  const at = (name: string): string => `${EXAMPLE}/${name}`;

  test("T-ACB-06 the committed example is exactly what the synthetic chain and the reader produce, and nothing else is in it", () => {
    const expected = exampleFiles();
    for (const [name, text] of Object.entries(expected)) assert.equal(read(at(name)), text, name);
    assert.deepEqual(list(EXAMPLE).map((f) => f.split("/").at(-1)).sort(), [...Object.keys(expected), "MANIFEST.wwip.identity.txt", "MANIFEST.wwip.json", "SHA512SUMS"].sort());
    const report = JSON.parse(read(at("report.json"))) as { assessment: { value: string; counts: Record<string, string> }; structure: { implementation: { comparison: string } } };
    assert.deepEqual([report.assessment.value, report.assessment.counts["exposed"], report.assessment.counts["required"], report.structure.implementation.comparison], ["THRESHOLD_MET_BY_EXPOSED_KEYS", "2", "2", "MATCH"]);
  });

  test("T-ACB-07 the command line reproduces the example byte for byte: both plans, then the report", () => {
    const first = node([CLI, "plan", ...subjectArgs]);
    assert.deepEqual([first.status, first.stdout], [EXIT.OK, read(at("account.request.json"))]);
    const second = node([CLI, "plan", ...subjectArgs, "--account-responses", at("account.response.json")]);
    assert.deepEqual([second.status, second.stdout], [EXIT.OK, read(at("signers.request.json"))]);
    const responses = ["--account-responses", at("account.response.json"), "--signer-responses", at("signers.response.json")];
    const assessed = node([CLI, "assess", ...subjectArgs, ...responses, "--expect-singleton", SINGLETON, "--json"]);
    assert.deepEqual([assessed.status, assessed.stdout, assessed.stderr], [EXIT.OK, read(at("report.json")), ""]);
    const text = node([CLI, "assess", ...subjectArgs, ...responses]);
    assert.equal(text.status, EXIT.OK);
    assert.ok(text.stdout.includes("SIGNER_KEY_EXPOSURE THRESHOLD_MET_BY_EXPOSED_KEYS: 2 exposed, 2 required") && text.stdout.endsWith(`${DESIGNATION}\n`));
  });

  test("T-ACB-08 usage errors, missing files and refused inputs each have their exit code and write no report", () => {
    const responses = ["--account-responses", at("account.response.json"), "--signer-responses", at("signers.response.json")];
    for (const args of [[], ["send"], ["plan"], ["plan", ...subjectArgs, "--json"], ["plan", ...subjectArgs, "--chain", "1"], ["plan", "--chain", "01", "--account", EXAMPLE_ACCOUNT, "--block", "1"],
      ["plan", ...subjectArgs, "--expect-singleton", SINGLETON], ["plan", ...subjectArgs, "--account-responses", "--json"], ["assess", ...subjectArgs], ["assess", ...subjectArgs, ...responses, "--url", "x"], ["assess", ...subjectArgs, ...responses, "--expect-singleton", "0x12"]]) {
      const run = node([CLI, ...args]);
      assert.deepEqual([run.status, run.stdout], [EXIT.USAGE, ""], args.join(" "));
    }
    assert.equal(node([CLI, "--help"]).status, EXIT.OK);
    assert.match(node([CLI, "--version"]).stdout, /^walletwall-account-control 0\.1\.0\n$/);
    const missing = node([CLI, "assess", ...subjectArgs, "--account-responses", at("absent.json"), "--signer-responses", at("signers.response.json")]);
    assert.deepEqual([missing.status, missing.stdout], [EXIT.NO_INPUT, ""]);
    const swapped = node([CLI, "assess", ...subjectArgs, "--account-responses", at("signers.response.json"), "--signer-responses", at("account.response.json")]);
    assert.deepEqual([swapped.status, swapped.stdout], [EXIT.REFUSED, ""]);
    assert.match(swapped.stderr, /^REFUSED [A-Z_]+ \(account stage\)/);
    const otherBlock = node([CLI, "assess", "--chain", "1", "--account", EXAMPLE_ACCOUNT, "--block", "999", ...responses]);
    assert.deepEqual([otherBlock.status, otherBlock.stderr.startsWith("REFUSED BLOCK_NUMBER_MISMATCH")], [EXIT.REFUSED, true]);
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
});

describe("T-ACB documents and synthetic inputs", () => {
  const readme = read("packages/account-control/README.md");

  test("T-ACB-10 the README carries the designation, every fixed non-claim, the six methods and both values, and promises no protection", () => {
    assert.ok(readme.includes("**Status: experimental, pre-release and unaudited.**"));
    for (const id of DOES_NOT_ESTABLISH) assert.ok(readme.includes(`\`${id}\``), id);
    for (const m of READ_METHODS) assert.ok(readme.includes(`\`${m}\``), m);
    for (const v of ["THRESHOLD_MET_BY_EXPOSED_KEYS", "NOT_ESTABLISHED", "ADVERSARY_DERIVES_SECP256K1_PRIVATE_KEY_FROM_PUBLIC_KEY"]) assert.ok(readme.includes(v), v);
    assert.ok(readme.includes("There is no favourable value, on purpose."));
    assert.doesNotMatch(readme, /quantum[- ](?:safe|secure|proof|resistant)|post-quantum secur|guarantee|tamper-proof|risk[- ]free/i);
    assert.ok(readme.includes("WalletWall is not\naffiliated with it") || readme.includes("WalletWall is not affiliated with it"));
  });

  test("T-ACB-11 every address in the package is synthetic: one digit repeated, the list marker or zero", () => {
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
