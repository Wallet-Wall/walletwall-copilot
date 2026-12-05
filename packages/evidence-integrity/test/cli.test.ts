/**
 * The command line as shipped (scripts/evidence-verify.ts as a child process): usage errors (T-USE), output channels
 * (T-OUTP), the exit-code matrix (T-EXIT, T-EXC, T-XC), expectations end to end (T-EXP), receipt-path checks (T-AUX-11
 * to T-AUX-14), argument representability (T-NAME-07), determinism (T-DET), schemas and wording scans (T-SCH, T-UNI-12,
 * T-AS-04, T-AS-05, T-AUX-16). Conditions the shipped code cannot be made to show use a patched test build.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, describe, test } from "node:test";
import type { ResultObject } from "../src/core/objects.ts";
import { EXIT_CODES } from "../src/core/outcome.ts";
import { checkRun, fingerprintRun, type RunOutcome } from "../src/core/run.ts";
import { DOES_NOT_ESTABLISH, ESTABLISHES, TAGS } from "../src/core/vocabulary.ts";
import { l1Digest, serialize } from "../src/node/identity.ts";
import { CHECKED_AT, CLI, PLATFORM, VERIFIER, WINDOWS, drive, faultyAdapter, fixture, manifestValue, runBuild, runCli, runJson, sha512, testBuild, withStats, writeManifest, type CliRun, type Fixture, type Tree } from "./support/harness.ts";
import { validateReceipt, validateResult, validateRun } from "./support/schema.ts";

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});
const fx = (tree: Tree): Fixture => {
  const f = fixture(tree);
  fixtures.push(f);
  return f;
};
/** Check marks and ballot boxes (U+2713, U+2714, U+2705, U+2611), built from code points so this source stays ASCII. */
const CHECK_MARKS = new RegExp(`[${[0x2713, 0x2714, 0x2705, 0x2611].map((c) => String.fromCharCode(c)).join("")}]`);
const D = (path: string, content: string): { path: string; content: string } => ({ path, content });

/** Every JSON result this file sees, for the global checks of T-SCH, T-EXIT-03 and the scans. */
const seen: { args: readonly string[]; run: CliRun }[] = [];
function json(args: readonly string[]): CliRun & { r: ResultObject } {
  const run = runJson(args);
  seen.push({ args, run });
  return { ...run, r: run.json as unknown as ResultObject };
}
function usage(args: readonly string[], code: string): void {
  const run = runCli(args);
  seen.push({ args, run });
  assert.equal(run.code, 64, `${args.join(" ")}: ${run.stderr}`);
  assert.equal(run.stdout, "");
  assert.match(run.stderr, new RegExp(`usage error ${code}\\b`));
}
const scenario = (): { f: Fixture; manifest: string } => {
  const f = fx({ "a.txt": "a", "b.txt": "b" });
  return { f, manifest: writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a"), D("b.txt", "b")])) };
};

describe("T-USE usage errors (section 16.1)", () => {
  test("T-USE-01 each usage code: the code on standard error; exit 64; empty standard output", () => {
    const { f, manifest } = scenario();
    usage([], "UNKNOWN_COMMAND");
    usage(["verify"], "UNKNOWN_COMMAND");
    usage(["check", "--manifest", manifest, "--root", f.root, "--bogus"], "UNKNOWN_OPTION");
    usage(["check", `--receipt=${join(f.out, "r.json")}`, "--manifest", manifest, "--root", f.root], "UNKNOWN_OPTION");
    usage(["check", "--manifest", manifest], "MISSING_ARGUMENT");
    usage(["fingerprint"], "MISSING_ARGUMENT");
    usage(["check", "--manifest", manifest, "--root"], "MISSING_ARGUMENT");
    usage(["vectors", "--json", "--json"], "REPEATED_OPTION");
    usage(["vectors", "extra"], "UNEXPECTED_ARGUMENT");
    usage(["fingerprint", "a", "b"], "UNEXPECTED_ARGUMENT");
    usage(["--version", "x"], "UNEXPECTED_ARGUMENT");
    usage(["fingerprint", "a", "--expect-sha512", "x", "--expect-sums", "y"], "CONFLICTING_OPTIONS");
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt-files"], "CONFLICTING_OPTIONS");
    usage(["fingerprint", `a${String.fromCharCode(0xfffd)}b`], "ARGUMENT_NOT_REPRESENTABLE");
    writeFileSync(join(f.out, "exists.json"), "x");
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.out, "exists.json")], "OUTPUT_EXISTS");
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.out, "nope", "r.json")], "OUTPUT_PARENT_INVALID");
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.root, "r.json")], "OUTPUT_INSIDE_SCOPE");
  });
  test("T-USE-02 several usage errors at once: the first in section 16.1 order", () => {
    usage(["check", "--bogus", "--manifest"], "UNKNOWN_OPTION");
    usage(["check", "--root", "r", "--root", "r"], "MISSING_ARGUMENT");
    usage(["fingerprint", "a", "b", "--json", "--json"], "REPEATED_OPTION");
    usage(["fingerprint", "a", "b", "--receipt-time"], "UNEXPECTED_ARGUMENT");
  });
  test("T-USE-03 options naming another algorithm, such as --expect-sha256: UNKNOWN_OPTION (X11)", () => {
    usage(["fingerprint", "a", "--expect-sha256", "b".repeat(64)], "UNKNOWN_OPTION");
    usage(["check", "--manifest", "m", "--root", "r", "--expect-sha3-512", "c"], "UNKNOWN_OPTION");
  });
  test("T-NAME-07 a path argument containing U+FFFD (all platforms) is refused: ARGUMENT_NOT_REPRESENTABLE; exit 64", () => {
    const { f, manifest } = scenario();
    usage(["check", "--manifest", manifest, "--root", `${f.root}${String.fromCharCode(0xfffd)}`], "ARGUMENT_NOT_REPRESENTABLE");
    usage(["check", "--manifest", manifest, "--root", f.root, "--expect-sums", `x${String.fromCharCode(0xfffd)}`], "ARGUMENT_NOT_REPRESENTABLE");
  });
});

describe("T-AUX-11 to T-AUX-14 the receipt path and acquisition order (AX-10, AX-13)", () => {
  test("T-AUX-11 a receipt path that exists as a file, a directory or a dangling link: OUTPUT_EXISTS; exit 64; no input read", () => {
    const { f } = scenario();
    const absentManifest = join(f.out, "absent.json");
    writeFileSync(join(f.out, "file"), "x");
    mkdirSync(join(f.out, "dir"));
    usage(["check", "--manifest", absentManifest, "--root", f.root, "--receipt", join(f.out, "file")], "OUTPUT_EXISTS");
    usage(["check", "--manifest", absentManifest, "--root", f.root, "--receipt", join(f.out, "dir")], "OUTPUT_EXISTS");
    if (!WINDOWS) {
      symlinkSync(join(f.out, "nowhere"), join(f.out, "dangling"));
      usage(["fingerprint", join(f.root, "a.txt"), "--receipt", join(f.out, "dangling")], "OUTPUT_EXISTS");
    }
  });
  test("T-AUX-12 a receipt parent that is missing or a file: OUTPUT_PARENT_INVALID; exit 64", () => {
    const { f, manifest } = scenario();
    writeFileSync(join(f.out, "file"), "x");
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.out, "missing", "r.json")], "OUTPUT_PARENT_INVALID");
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.out, "file", "r.json")], "OUTPUT_PARENT_INVALID");
  });
  test("T-AUX-13 a receipt parent inside the scope: directly, through a link or junction, and through an identity-equal chain", async () => {
    const { f, manifest } = scenario();
    mkdirSync(join(f.root, "sub"));
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.root, "sub", "r.json")], "OUTPUT_INSIDE_SCOPE");
    symlinkSync(f.root, join(f.out, "alias"), WINDOWS ? "junction" : "dir");
    usage(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.out, "alias", "r.json")], "OUTPUT_INSIDE_SCOPE");
    // A bind mount (simulated): the parent's chain reports the scope root's identity although its path is elsewhere.
    mkdirSync(join(f.out, "mount"));
    let rootId: { dev: bigint; ino: bigint } | null = null;
    const adapter = faultyAdapter({
      stats: (c, s) => {
        if (c.op === "lstat" && rootId === null && c.path === f.root.replaceAll("\\", "/")) rootId = { dev: s.dev, ino: s.ino };
        return c.op === "stat" && c.path.endsWith("/out/mount") && rootId !== null ? withStats(s, rootId) : s;
      },
    });
    const { outcome } = await drive(checkRun({ manifestPath: manifest, rootPath: f.root, expectation: { source: "NONE" }, receipt: { path: join(f.out, "mount", "r.json"), files: false, time: false }, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter });
    assert.deepEqual(outcome, { kind: "USAGE", code: "OUTPUT_INSIDE_SCOPE" });
    // An unavailable identity on the chain fails closed (the parent cannot be shown to be outside).
    const closed = faultyAdapter({ stats: (c, s) => (c.op === "stat" && c.path.endsWith("/out/mount") ? withStats(s, { ino: 0n }) : s) });
    const { outcome: o2 } = await drive(checkRun({ manifestPath: manifest, rootPath: f.root, expectation: { source: "NONE" }, receipt: { path: join(f.out, "mount", "r.json"), files: false, time: false }, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter: closed });
    assert.deepEqual(o2, { kind: "USAGE", code: "OUTPUT_INSIDE_SCOPE" });
  });
  test("T-AUX-14 a missing scope root and a malformed manifest: exit 66; manifest admission NOT_READ (Y03)", () => {
    const { f } = scenario();
    const bad = join(f.out, "bad.json");
    writeFileSync(bad, "{");
    const run = json(["check", "--manifest", bad, "--root", join(f.base, "absent")]);
    assert.equal(run.code, 66);
    assert.equal(run.r.manifest!.admission, "NOT_READ");
  });
});

describe("T-EXP expectations end to end (section 13)", () => {
  test("T-EXP-01 an argument value equal to the target's digest or the manifest identity: MATCH; exit 0", () => {
    const { f, manifest } = scenario();
    assert.equal(json(["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("a")]).r.expectation.comparison, "MATCH");
    const id = l1Digest(TAGS.manifest, JSON.parse(readFileSync(manifest, "utf8"))).digest;
    const run = json(["check", "--manifest", manifest, "--root", f.root, "--expect-manifest", id]);
    assert.deepEqual([run.code, run.r.expectation.comparison, run.r.assurance.case], [0, "MATCH", "CM_COMPLETE_EXPECTED"]);
  });
  test("T-EXP-02 an argument value of a different file or manifest: EXPECTATION_MISMATCH; exit 1", () => {
    const { f, manifest } = scenario();
    const fp = json(["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("b")]);
    assert.deepEqual([fp.code, fp.r.findings.map((x) => [x.code, x.role])], [1, [["EXPECTATION_MISMATCH", "TARGET"]]]);
    const cm = json(["check", "--manifest", manifest, "--root", f.root, "--expect-manifest", sha512("b")]);
    assert.deepEqual([cm.code, cm.r.coverage!.scope], [1, "NOT_EVALUATED"]);
  });
  test("T-EXP-05 sums files with two spaces and with a space and an asterisk: MATCH in both", () => {
    const { f } = scenario();
    for (const sep of ["  ", " *"]) {
      const sums = join(f.out, sep === "  " ? "two-spaces.sha512" : "asterisk.sha512");
      writeFileSync(sums, `${sha512("a")}${sep}a.txt\n`);
      assert.equal(json(["fingerprint", join(f.root, "a.txt"), "--expect-sums", sums]).r.expectation.comparison, "MATCH");
    }
  });
  test("T-EXP-10 sums files of 4,096 and 4,097 bytes: admitted; EXPECTATION_TOO_LARGE with zero bytes read", async () => {
    const { f } = scenario();
    // 128 + 2 + name + LF = 4096 bytes: a long directory prefix (only the last component is compared, EP-5).
    const name = `${"d/".repeat(1980)}a.txt`;
    writeFileSync(join(f.out, "at.sha512"), `${sha512("a")}  ${name}\n`);
    writeFileSync(join(f.out, "over.sha512"), `${sha512("a")}  x${name}\n`);
    assert.equal(readFileSync(join(f.out, "at.sha512")).length, 4096);
    assert.equal(json(["fingerprint", join(f.root, "a.txt"), "--expect-sums", join(f.out, "at.sha512")]).r.expectation.comparison, "MATCH");
    const reads: { path: string; length: number }[] = [];
    const { outcome } = await drive(fingerprintRun({ target: join(f.root, "a.txt"), expectation: { source: "SUMS_FILE", path: join(f.out, "over.sha512") }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter: faultyAdapter({ reads }) });
    const r = (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
    assert.deepEqual([r.expectation.error!.class, r.expectation.error!.code], ["E1", "EXPECTATION_TOO_LARGE"]);
    assert.equal(reads.filter((x) => x.path.endsWith("over.sha512")).length, 0);
  });
  test("T-EXP-11 check with a manifest identity mismatch and a declared total above the limit: exit 1; scope NOT_EVALUATED; no PRECHECK (Y05)", () => {
    const f = fx({ "a.txt": "a" });
    const manifest = writeManifest(join(f.out, "m.json"), { ...manifestValue([D("a.txt", "a")]), files: [{ path: "a.txt", bytes: "99999999999", sha512: sha512("a") }] });
    const run = json(["check", "--manifest", manifest, "--root", f.root, "--expect-manifest", "e".repeat(128)]);
    assert.deepEqual([run.code, run.r.coverage!.scope, run.r.findings.map((x) => x.code)], [1, "NOT_EVALUATED", ["EXPECTATION_MISMATCH"]]);
  });
  test("T-EXP-12 a planted expected value appears nowhere: not on standard output, standard error, in results or receipts", () => {
    const { f, manifest } = scenario();
    const planted = "d".repeat(64) + "e".repeat(64);
    const sums = join(f.out, "m.json.sha512");
    writeFileSync(sums, `${planted}  m.json\n`);
    const runs = [
      runCli(["fingerprint", join(f.root, "a.txt"), "--expect-sha512", planted, "--json", "--receipt", join(f.out, "r1.json")]),
      runCli(["fingerprint", join(f.root, "a.txt"), "--expect-sha512", planted]),
      runCli(["check", "--manifest", manifest, "--root", f.root, "--expect-sums", sums, "--json", "--receipt", join(f.out, "r2.json")]),
      runCli(["check", "--manifest", manifest, "--root", f.root, "--expect-manifest", `${planted.slice(1)}X`]),
    ];
    for (const r of runs) assert.ok(!r.stdout.includes(planted.slice(0, 40)) && !r.stderr.includes(planted.slice(0, 40)));
    for (const p of ["r1.json", "r2.json"]) assert.ok(!readFileSync(join(f.out, p), "utf8").includes(planted.slice(0, 40)));
  });
  test("T-EXP-13 both an argument and a sums file: CONFLICTING_OPTIONS; exit 64", () => usage(["check", "--manifest", "m", "--root", "r", "--expect-manifest", "a", "--expect-sums", "s"], "CONFLICTING_OPTIONS"));
  test("T-EXP-14 a sums file inside the scope that is not a declared sidecar: EXTRA_FILE", () => {
    const { f, manifest } = scenario();
    const id = l1Digest(TAGS.manifest, JSON.parse(readFileSync(manifest, "utf8"))).digest;
    writeFileSync(join(f.root, "m.json.sha512"), `${id}  m.json\n`);
    const run = json(["check", "--manifest", manifest, "--root", f.root, "--expect-sums", join(f.root, "m.json.sha512")]);
    assert.deepEqual(run.r.findings.map((x) => `${x.code} ${x.path}`), ["EXTRA_FILE m.json.sha512"]);
    assert.equal(run.r.expectation.comparison, "MATCH");
  });
});

describe("T-OUTP output channels (OC-1 to OC-3)", () => {
  test("T-OUTP-01 --json for every outcome: exactly one JCS-WW text and one LF", () => {
    const { f, manifest } = scenario();
    const bad = join(f.out, "bad.json");
    writeFileSync(bad, "[]");
    const over = writeManifest(join(f.out, "over.json"), { ...manifestValue([D("a.txt", "a"), D("b.txt", "b")]), files: [{ path: "a.txt", bytes: "4294967297", sha512: sha512("a") }, { path: "b.txt", bytes: "1", sha512: sha512("b") }] });
    const runs = [
      json(["check", "--manifest", manifest, "--root", f.root]),
      json(["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("x")]),
      json(["check", "--manifest", over, "--root", f.root]),
      json(["check", "--manifest", bad, "--root", f.root]),
      json(["fingerprint", join(f.root, "none")]),
    ];
    assert.deepEqual(runs.map((r) => r.r.outcome), ["SUCCESS", "NEGATIVE", "INDETERMINATE", "REFUSED", "NO_INPUT"]);
    for (const r of runs) {
      assert.equal(r.stdout, serialize(JSON.parse(r.stdout)));
      assert.equal(r.stdout.indexOf("\n"), r.stdout.length - 1);
    }
  });
  test("T-OUTP-02 exit 64, and exit 70 from an internal error injected in a test build: empty standard output", () => {
    const { f, manifest } = scenario();
    usage(["nope"], "UNKNOWN_COMMAND");
    const build = testBuild([{ file: "packages/evidence-integrity/src/core/objects.ts", from: "export function assembleCheck(a: CheckAssembly): ResultObject {", to: "export function assembleCheck(a: CheckAssembly): ResultObject {\n  if (a.manifest.admission === \"ADMITTED\") throw new Error(\"injected internal error\");" }]);
    try {
      const run = runBuild(build.cli, ["check", "--manifest", manifest, "--root", f.root, "--json"]);
      assert.equal(run.code, 70);
      assert.equal(run.stdout, "");
      assert.match(run.stderr, /INTERNAL_ERROR/);
    } finally {
      build.cleanup();
    }
  });
  test("T-OUTP-03 standard error never carries planted content or expected-value markers", () => {
    const f = fx({ "a.txt": "CONTENT-MARKER-1234567" });
    const manifest = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "different-content-xyz")]));
    const runs = [runCli(["check", "--manifest", manifest, "--root", f.root]), runCli(["fingerprint", join(f.root, "a.txt"), "--expect-sha512", "9".repeat(128)])];
    for (const r of runs) assert.ok(!r.stderr.includes("CONTENT-MARKER") && !r.stderr.includes("9".repeat(20)) && !r.stdout.includes("CONTENT-MARKER"));
  });
  test("T-OUTP-04 --help and --version: exit 0; no file read; the experimental, pre-release and unaudited designation", () => {
    const build = testBuild([{ file: "packages/evidence-integrity/src/node/fs-adapter.ts", from: "    async perform(effect, signal) {", to: "    async perform(effect, signal) {\n      throw new Error(\"no file may be read\");" }]);
    try {
      for (const flag of ["--help", "--version"]) {
        const run = runBuild(build.cli, [flag]);
        assert.equal(run.code, 0);
        assert.match(run.stdout, /Experimental, pre-release and unaudited/);
      }
    } finally {
      build.cleanup();
    }
  });
  test("T-OUTP-05 standard output closed before the result is written: exit 73, the outcome named on standard error (Y11)", async () => {
    const { f, manifest } = scenario();
    const bad = join(f.out, "bad.json");
    writeFileSync(bad, "{");
    for (const [args, outcome] of [[["check", "--manifest", manifest, "--root", f.root, "--json"], "SUCCESS"], [["check", "--manifest", bad, "--root", f.root, "--json"], "REFUSED"]] as const) {
      const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.destroy();
      let err = "";
      child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
      const code = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
      assert.equal(code, 73, err);
      assert.match(err, new RegExp(`STDOUT_WRITE_FAILED outcome=${outcome}`));
    }
  });
  test("T-OUTP-06 results carry no clock reading and no temporary-directory path", () => {
    const { f, manifest } = scenario();
    const out = runCli(["check", "--manifest", manifest, "--root", f.root, "--json"]).stdout;
    assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(out));
    assert.ok(!out.includes("wwip-") && !out.includes(f.base.replaceAll("\\", "\\\\")));
  });
});

describe("T-EXIT and T-EXC the exit-code matrix (EX-1 to EX-6)", () => {
  test("T-EXIT-01 rows X01 and X29 for every command: exit 0", () => {
    const { f, manifest } = scenario();
    const id = l1Digest(TAGS.manifest, JSON.parse(readFileSync(manifest, "utf8"))).digest;
    for (const args of [["fingerprint", join(f.root, "a.txt")], ["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("a")], ["check", "--manifest", manifest, "--root", f.root], ["check", "--manifest", manifest, "--root", f.root, "--expect-manifest", id], ["vectors"], ["--help"], ["--version"]]) {
      assert.equal(runCli(args).code, 0, args.join(" "));
    }
  });
  test("T-EXIT-02 rows X02 to X30 for the applicable command columns", () => {
    const { f, manifest } = scenario();
    const m = (v: unknown, n: string): string => writeManifest(join(f.out, n), v);
    const sums = (text: string, n: string): string => {
      writeFileSync(join(f.out, n), text);
      return join(f.out, n);
    };
    const rows: [string, string[], number][] = [
      ["X02", ["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("x")], 1],
      ["X03", ["check", "--manifest", m(manifestValue([D("a.txt", "x"), D("b.txt", "b")]), "x03.json"), "--root", f.root], 1],
      ["X05", ["check", "--manifest", m({ ...manifestValue([D("a.txt", "a")]), files: [{ path: "a.txt", bytes: "4294967297", sha512: sha512("a") }, { path: "b.txt", bytes: "1", sha512: sha512("b") }] }, "x05.json"), "--root", f.root], 3],
      ["X09", ["check", "--manifest", m({ ...manifestValue([]), files: [{ path: "a.txt", bytes: "1", sha512: sha512("a"), blake3: "x" }] }, "x09.json"), "--root", f.root], 2],
      ["X10", ["fingerprint", join(f.root, "a.txt"), "--expect-sha512", "a".repeat(64)], 2],
      ["X10", ["check", "--manifest", manifest, "--root", f.root, "--expect-sums", sums(`${"a".repeat(64)}  m.json\n`, "x10.sha512")], 2],
      ["X12", ["check", "--manifest", m({ ...manifestValue([D("a.txt", "a")]), manifestVersion: "0.2" }, "x12.json"), "--root", f.root], 2],
      ["X14", ["check", "--manifest", m({ ...manifestValue([D("a.txt", "a")]), selfPath: "a.txt" }, "x14.json"), "--root", f.root], 2],
      ["X15", ["fingerprint", join(f.root, "a.txt"), "--expect-sums", sums(`${sha512("a")}  other.txt\n`, "x15.sha512")], 2],
      ["X17", ["fingerprint", join(f.root, "nothing")], 66],
      ["X17", ["check", "--manifest", join(f.out, "none.json"), "--root", f.root], 66],
      ["X17", ["fingerprint", join(f.root, "a.txt"), "--expect-sums", join(f.out, "none.sha512")], 66],
      ["X18", ["check", "--manifest", f.out, "--root", f.root], 2],
      ["X18", ["check", "--manifest", manifest, "--root", join(f.root, "a.txt")], 2],
      ["X21", ["check", "--manifest", m({ ...manifestValue([D("a.txt", "a")]), files: [{ path: "a.txt", bytes: "68719476737", sha512: sha512("a") }] }, "x21.json"), "--root", f.root], 2],
      ["X30", ["fingerprint", f.root], 2],
    ];
    for (const [rowId, args, code] of rows) {
      const run = json(args);
      assert.equal(run.code, code, `${rowId}: ${run.stdout.slice(0, 300)} ${run.stderr}`);
    }
  });
  test("T-EXIT-02 X20 a target above the file limit (sparse 2^32 + 1 bytes): TARGET_TOO_LARGE with no byte read; exit 2", { skip: WINDOWS && "sparse files need extra tooling on Windows" }, () => {
    const f = fx({});
    const big = join(f.root, "huge.bin");
    writeFileSync(big, "");
    truncateSync(big, 2 ** 32 + 1);
    const run = json(["fingerprint", big]);
    assert.deepEqual([run.code, run.r.fingerprint!.status, run.r.fingerprint!.reason], [2, "REFUSED", "LIMIT"]);
  });
  test("T-EXIT-02 X16 and X26: a mis-pinned vector file (2) and a failed receipt write (73), in test builds", () => {
    const { f, manifest } = scenario();
    const pin = testBuild([], { "conformance/wwip-vectors-0.1.json": "not json at all\n" });
    const write = testBuild([{ file: "packages/evidence-integrity/src/node/fs-adapter.ts", from: "      file.writeAll(bytes);", to: "      file.writeAll(bytes);\n      throw new Error(\"injected write failure\");" }]);
    try {
      const v = runBuild(pin.cli, ["vectors", "--json"]);
      assert.equal(v.code, 2);
      const run = JSON.parse(v.stdout) as { findings: { code: string }[] };
      assert.deepEqual(run.findings.map((x) => x.code), ["VECTOR_FILE_PIN_MISMATCH"]);
      const receipt = join(f.out, "r.json");
      const w = runBuild(write.cli, ["check", "--manifest", manifest, "--root", f.root, "--json", "--receipt", receipt]);
      assert.equal(w.code, 73);
      assert.match(w.stderr, /RECEIPT_WRITE_FAILED outcome=SUCCESS residual=INVALIDATED\n/);
      assert.equal(statSync(receipt).size, 0, "the created file was invalidated, not removed");
      assert.equal((JSON.parse(w.stdout) as ResultObject).receipt.status, "FAILED");
      assert.equal((JSON.parse(w.stdout) as ResultObject).outcome, "SUCCESS", "EX-6: the outcome is kept when 73 replaces the code");
    } finally {
      pin.cleanup();
      write.cleanup();
    }
  });
  test("T-EXC-01 combined conditions Y01 to Y04, Y13, Y14 and Y16", () => {
    const { f, manifest } = scenario();
    const bad = join(f.out, "bad.json");
    writeFileSync(bad, "{");
    usage(["check", "--manifest", bad, "--root", f.root, "--bogus"], "UNKNOWN_OPTION");
    writeFileSync(join(f.out, "exists.json"), "x");
    usage(["check", "--manifest", bad, "--root", f.root, "--receipt", join(f.out, "exists.json")], "OUTPUT_EXISTS");
    assert.equal(json(["check", "--manifest", bad, "--root", join(f.base, "none")]).code, 66);
    const y04 = json(["check", "--manifest", bad, "--root", f.root, "--receipt", join(f.out, "y04.json")]);
    assert.deepEqual([y04.code, y04.r.receipt.status], [2, "NOT_ELIGIBLE"]);
    const y13 = json(["check", "--manifest", writeManifest(join(f.out, "y13.json"), { type: "x", files: 3 }), "--root", f.root]);
    assert.deepEqual([y13.code, y13.r.manifest!.error!.code], [2, "WRONG_TYPE"]);
    const y14 = json(["check", "--manifest", writeManifest(join(f.out, "y14.json"), { ...manifestValue([D("a.txt", "a")]), files: [{ path: "-b", bytes: "x", sha512: "z" }] }), "--root", f.root]);
    assert.deepEqual([y14.code, y14.r.manifest!.error!.code, y14.r.manifest!.error!.reason], [2, "INVALID_PATH", "LEADING_HYPHEN"]);
    const late = testBuild([{ file: "scripts/evidence-verify.ts", from: "  const written = await writeStdout(text);", to: "  if (outcome.kind === \"RESULT\" && outcome.result.receipt.status === \"WRITTEN\") throw new Error(\"injected after the receipt\");\n  const written = await writeStdout(text);" }]);
    try {
      const receipt = join(f.out, "y16.json");
      const y16 = runBuild(late.cli, ["check", "--manifest", manifest, "--root", f.root, "--json", "--receipt", receipt]);
      assert.deepEqual([y16.code, y16.stdout], [70, ""]);
      validateReceipt(JSON.parse(readFileSync(receipt, "utf8")));
    } finally {
      late.cleanup();
    }
  });
  test("T-EXIT-03 every scenario: the exit code agrees with the outcome by EX-3", () => {
    let checked = 0;
    for (const { run } of seen) {
      if (run.code === 64 || run.code === 70 || run.code === 73 || !run.stdout.startsWith("{")) continue;
      const o = (JSON.parse(run.stdout) as { outcome: keyof typeof EXIT_CODES }).outcome;
      assert.equal(run.code, EXIT_CODES[o]);
      checked++;
    }
    assert.ok(checked > 20, `${checked}`);
  });
});

describe("T-DET determinism (OS-4)", () => {
  test("T-DET-01 the same scenario run twice: byte-identical results and receipts", () => {
    const { f, manifest } = scenario();
    const a = runCli(["check", "--manifest", manifest, "--root", f.root, "--json", "--receipt", join(f.out, "1.json"), "--receipt-files"]);
    const b = runCli(["check", "--manifest", manifest, "--root", f.root, "--json", "--receipt", join(f.out, "2.json"), "--receipt-files"]);
    assert.equal(JSON.stringify({ ...JSON.parse(a.stdout), receipt: null }), JSON.stringify({ ...JSON.parse(b.stdout), receipt: null }));
    assert.deepEqual(readFileSync(join(f.out, "1.json")), readFileSync(join(f.out, "2.json")));
  });
  test("T-DET-02 platform-neutral scenarios give the same bytes on Linux and on Windows (golden digests)", () => {
    const f = fx({ "a.txt": "alpha\n", docs: { "b.txt": "bravo\n", e: {} }, "x.bin": "extra" });
    const manifest = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "alpha\n"), D("docs/b.txt", "bravo!"), D("gone", "g")], { sidecarPaths: ["z.sig"] }));
    const out = runCli(["check", "--manifest", manifest, "--root", f.root, "--json"]).stdout;
    const fp = runCli(["fingerprint", join(f.root, "a.txt"), "--json"]).stdout;
    assert.equal(sha512(out), GOLDEN.check, out);
    assert.equal(sha512(fp), GOLDEN.fingerprint, fp);
  });
  test("T-DET-04 timed receipts are exempt from byte comparison: they differ only in checkedAt", () => {
    const { f, manifest } = scenario();
    runCli(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.out, "t1.json"), "--receipt-time"]);
    runCli(["check", "--manifest", manifest, "--root", f.root, "--receipt", join(f.out, "t2.json"), "--receipt-time"]);
    const [a, b] = ["t1.json", "t2.json"].map((n) => JSON.parse(readFileSync(join(f.out, n), "utf8")) as Record<string, unknown>);
    assert.deepEqual({ ...a, checkedAt: null }, { ...b, checkedAt: null });
  });
});

/** Golden digests of the T-DET-02 outputs (identical on every platform; recorded from a run of this suite). */
const GOLDEN = {
  check: "8f9adbbffff0ecb0fd026734555f29410dbf987384df8fc06fbf2ade211e146dbfbaae27a5aec9aed3b5ecb02f348c762ef77861f117671ffdb0b3868107ad47",
  fingerprint: "1a182f3fb7365290b6799959650baecc714e77fe3dbda62ba96046b9c2b61cca079a81eee7f1e5cb4db1b9d0bfc22751eb0d969126eb94ef35562d4b8f03f2fa",
};

describe("T-SCH, T-UNI-12, T-AS-04, T-AS-05 and T-AUX-16 over everything this suite emitted", () => {
  test("T-AS-04 human-readable output for each case: the exact registry texts, in order, with 'Authenticity: not established'", () => {
    const { f, manifest } = scenario();
    for (const args of [["check", "--manifest", manifest, "--root", f.root], ["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("a")], ["fingerprint", join(f.root, "absent")]]) {
      const human = runCli(args).stdout;
      const machine = runJson(args).json as unknown as ResultObject;
      const lines = human.split("\n");
      const at = (s: string): number => lines.indexOf(s);
      assert.ok(at(`Operation: ${machine.operation}`) === 0 && at(`Outcome: ${machine.outcome}`) === 1);
      const auth = at("Authenticity: not established");
      const est = at("Establishes:");
      const not = at("This run does not establish:");
      assert.ok(auth > 1 && est > auth && not > est);
      const estTexts = machine.assurance.establishes.map((id) => `  - ${ESTABLISHES.find(([x]) => x === id)![2]}`);
      const notTexts = machine.assurance.doesNotEstablish.map((id) => `  - ${DOES_NOT_ESTABLISH.find(([x]) => x === id)![1]}`);
      assert.deepEqual(lines.slice(est + 1, est + 1 + estTexts.length), estTexts);
      assert.deepEqual(lines.slice(not + 1, not + 1 + notTexts.length), notTexts);
      if (machine.operation === "CHECK_MANIFEST") assert.ok(lines.includes(`Coverage: scope ${machine.coverage!.scope}, complete ${String(machine.coverage!.complete)}`));
    }
  });
  test("T-AS-05 no output uses verified, valid, authentic, trusted or certified as a summary, nor a check mark or a badge", () => {
    const { f, manifest } = scenario();
    const outputs = [...seen.map((s) => s.run.stdout + s.run.stderr), runCli(["check", "--manifest", manifest, "--root", f.root]).stdout, runCli(["vectors"]).stdout, runCli(["--help"]).stdout];
    for (const o of outputs) {
      assert.ok(!/\b(?:verified|valid|authentic|trusted|certified)\b/i.test(o), o.slice(0, 200));
      assert.ok(!CHECK_MARKS.test(o));
    }
  });
  test("T-SCH-01 T-SCH-03 T-UNI-12 every result and conformance run emitted here validates, is closed, ASCII-only and consistent", () => {
    let n = 0;
    for (const { run } of seen) {
      if (!run.stdout.startsWith("{")) continue;
      const o = JSON.parse(run.stdout) as Record<string, unknown>;
      if (o["type"] === "walletwall.integrity.conformance-run") validateRun(o);
      else validateResult(o);
      n++;
    }
    validateRun(runJson(["vectors"]).json);
    assert.ok(n > 25, `${n}`);
  });
  test("T-AUX-16 errors, findings and diagnostics never carry a planted content marker", () => {
    const f = fx({ "a.txt": "PLANTED-CONTENT-77" });
    const bad = join(f.out, "bad.json");
    writeFileSync(bad, "{\"PLANTED-CONTENT-77\": 1}");
    for (const args of [["check", "--manifest", bad, "--root", f.root, "--json"], ["fingerprint", join(f.root, "a.txt"), "--json"], ["check", "--manifest", join(f.root, "a.txt"), "--root", f.root]]) {
      const r = runCli(args);
      assert.ok(!r.stdout.includes("PLANTED-CONTENT") && !r.stderr.includes("PLANTED-CONTENT"));
    }
  });
});

after(() => {
  seen.length = 0;
});
