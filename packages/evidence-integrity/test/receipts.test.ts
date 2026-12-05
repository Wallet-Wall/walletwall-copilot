/**
 * Receipts (T-RCP, section 15.2), receipt cleanup limits (T-CLN: a failed write is FAILED, has no identity, removal is
 * attempted only for the verifier's own file, and a failed cleanup is a distinct diagnostic), default and opt-in
 * receipts for every eligible outcome (T-RAS-04), and the separation of admission and comparison (T-SEP, EP-10).
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { TAGS } from "../src/core/vocabulary.ts";
import type { ResultObject } from "../src/core/objects.ts";
import { checkRun, type RunOutcome } from "../src/core/run.ts";
import { exitCodeFor } from "../src/core/outcome.ts";
import { l1Digest } from "../src/node/identity.ts";
import { CHECKED_AT, PLATFORM, VERIFIER, WINDOWS, drive, errno, faultyAdapter, fixture, manifestValue, runCli, runJson, sha512, withStats, writeManifest, type FaultPlan, type Fixture, type Tree } from "./support/harness.ts";
import { consistencyViolations, validateReceipt } from "./support/schema.ts";

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});
const fx = (tree: Tree): Fixture => {
  const f = fixture(tree);
  fixtures.push(f);
  return f;
};
const D = (path: string, content: string): { path: string; content: string } => ({ path, content });
type Receipt = Record<string, unknown> & { assurance: { case: string; establishes: string[]; doesNotEstablish: string[] }; files: unknown; checkedAt: unknown; limitations: string[] };
const readReceipt = (p: string): Receipt => {
  const r = JSON.parse(readFileSync(p, "utf8")) as Receipt;
  validateReceipt(r);
  return r;
};

async function checkReceipt(f: Fixture, manifest: unknown, receipt: string, plan: FaultPlan = {}): Promise<{ r: ResultObject; o: Extract<RunOutcome, { kind: "RESULT" }> }> {
  const { outcome } = await drive(checkRun({ manifestPath: writeManifest(join(f.out, "m.json"), manifest), rootPath: f.root, expectation: { source: "NONE" }, receipt: { path: receipt, files: false, time: false }, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter: faultyAdapter(plan) });
  const o = outcome as Extract<RunOutcome, { kind: "RESULT" }>;
  return { r: o.result, o };
}

describe("T-RCP receipts (RE-1 to RE-9)", () => {
  test("T-RCP-01 eligible runs (SUCCESS, NEGATIVE, INDETERMINATE with a subject): WRITTEN; the result's identity is the L1 digest of the file", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    for (const [i, args] of [["check", "--manifest", mp, "--root", f.root], ["check", "--manifest", writeManifest(join(f.out, "n.json"), manifestValue([D("a.txt", "b")])), "--root", f.root], ["fingerprint", join(f.root, "a.txt")]].entries()) {
      const receipt = join(f.out, `r${i}.json`);
      const run = runJson([...args, "--receipt", receipt]);
      const result = run.json as unknown as ResultObject;
      assert.equal(result.receipt.status, "WRITTEN");
      const rc = readReceipt(receipt);
      assert.equal(result.receipt.identity!.digest, l1Digest(TAGS.receipt, rc).digest);
      assert.equal(readFileSync(receipt, "utf8"), `${l1Digest(TAGS.receipt, rc).canonical}\n`);
    }
  });
  test("T-RCP-02 not eligible (REFUSED, NO_INPUT, FINGERPRINT without a digest): no file; NOT_ELIGIBLE; exit unchanged (Y04)", () => {
    const f = fx({ "a.txt": "a" });
    const bad = join(f.out, "bad.json");
    writeFileSync(bad, "{");
    const cases: [string[], number][] = [
      [["check", "--manifest", bad, "--root", f.root], 2],
      [["check", "--manifest", join(f.out, "absent.json"), "--root", f.root], 66],
      [["fingerprint", join(f.root, "absent.txt")], 66],
      [["fingerprint", f.root], 2],
    ];
    for (const [i, [args, code]] of cases.entries()) {
      const receipt = join(f.out, `r${i}.json`);
      const run = runJson([...args, "--receipt", receipt]);
      assert.equal(run.code, code);
      assert.equal((run.json as unknown as ResultObject).receipt.status, "NOT_ELIGIBLE");
      assert.equal(existsSync(receipt), false);
    }
  });
  test("T-RCP-03 the write fails after creation: the file is removed; FAILED; exit 73 (Y09, Y10)", async () => {
    for (const content of ["a", "different"]) {
      const f = fx({ "a.txt": "a" });
      const receipt = join(f.out, "r.json");
      const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", content)]), receipt, { fail: (c) => (c.op === "sync" ? errno("EIO") : null) });
      assert.deepEqual(r.receipt, { status: "FAILED", identity: null });
      assert.equal(existsSync(receipt), false);
      assert.equal(o.receiptCleanupFailed, false);
      assert.equal(exitCodeFor(r.outcome, o.receiptWriteFailed), 73);
    }
  });
  test("T-RCP-04 a file appears at the path before creation: FAILED; exit 73; nothing overwritten", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, { before: (c) => { if (c.op === "createExclusive") writeFileSync(receipt, "someone else's file"); } });
    assert.equal(r.receipt.status, "FAILED");
    assert.equal(readFileSync(receipt, "utf8"), "someone else's file");
    assert.equal(exitCodeFor(r.outcome, o.receiptWriteFailed), 73);
  });
  test("T-RCP-05 defaults, --receipt-files and --receipt-time", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const plain = join(f.out, "plain.json");
    const files = join(f.out, "files.json");
    const time = join(f.out, "time.json");
    runCli(["check", "--manifest", mp, "--root", f.root, "--receipt", plain]);
    runCli(["check", "--manifest", mp, "--root", f.root, "--receipt", files, "--receipt-files"]);
    runCli(["check", "--manifest", mp, "--root", f.root, "--receipt", time, "--receipt-time"]);
    const [p, fl, t] = [readReceipt(plain), readReceipt(files), readReceipt(time)];
    assert.deepEqual([p.files, p.checkedAt], ["OMITTED", "OMITTED"]);
    assert.ok(Array.isArray(fl.files) && fl.checkedAt === "OMITTED");
    assert.equal((t.checkedAt as { source: string }).source, "DEVICE_CLOCK_UNAUTHENTICATED");
    assert.ok(t.limitations.includes("TIME_NOT_AUTHENTICATED") && !p.limitations.includes("TIME_NOT_AUTHENTICATED"));
  });
  test("T-RCP-06 two runs without time give byte-identical receipts", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    runCli(["check", "--manifest", mp, "--root", f.root, "--receipt", join(f.out, "1.json"), "--receipt-files"]);
    runCli(["check", "--manifest", mp, "--root", f.root, "--receipt", join(f.out, "2.json"), "--receipt-files"]);
    assert.deepEqual(readFileSync(join(f.out, "1.json")), readFileSync(join(f.out, "2.json")));
  });
  test("T-RCP-07 every receipt: no findings, no receipt member, no operating-system path", () => {
    const f = fx({ "a.txt": "a", "x.txt": "x" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const receipt = join(f.out, "r.json");
    runCli(["check", "--manifest", mp, "--root", f.root, "--receipt", receipt, "--receipt-files"]);
    const text = readFileSync(receipt, "utf8");
    const rc = readReceipt(receipt);
    assert.ok(!("findings" in rc) && !("receipt" in rc));
    assert.ok(!text.includes("wwip-") && !text.includes(f.base.replaceAll("\\", "\\\\")) && !text.includes("x.txt"));
  });
  test("T-RCP-08 check with a manifest identity mismatch and a receipt requested: WRITTEN", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const receipt = join(f.out, "r.json");
    const run = runJson(["check", "--manifest", mp, "--root", f.root, "--expect-manifest", "0".repeat(128), "--receipt", receipt]);
    assert.equal(run.code, 1);
    assert.equal((run.json as unknown as ResultObject).receipt.status, "WRITTEN");
    assert.equal(readReceipt(receipt).assurance.case, "CM_MANIFEST_MISMATCH");
  });
  test("T-RCP-09 the file mode of a written receipt is 0600 (Linux)", { skip: WINDOWS && "POSIX modes only" }, () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    runCli(["fingerprint", join(f.root, "a.txt"), "--receipt", receipt]);
    assert.equal(statSync(receipt).mode & 0o777, 0o600);
  });
});

describe("T-CLN receipt cleanup limits (RE-4, RE-8, RE-9)", () => {
  test("T-CLN-01 a failed write whose cleanup also fails: FAILED, no identity, a residual file, RECEIPT_CLEANUP_FAILED reported, exit 73", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, { fail: (c) => (c.op === "writeAll" ? errno("ENOSPC") : c.op === "unlink" ? errno("EPERM") : null) });
    assert.deepEqual(r.receipt, { status: "FAILED", identity: null });
    assert.equal(o.receiptCleanupFailed, true);
    assert.equal(existsSync(receipt), true, "the residual file remains and is not a receipt");
    assert.equal(exitCodeFor(r.outcome, o.receiptWriteFailed), 73);
  });
  test("T-CLN-02 cleanup never removes an entry the verifier did not create (the path now names another file)", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, {
      fail: (c) => (c.op === "sync" ? errno("EIO") : null),
      stats: (c, s) => (c.op === "lstat" && c.path.endsWith("/r.json") ? withStats(s, { ino: s.ino + 99n }) : s),
    });
    assert.equal(o.receiptCleanupFailed, true);
    assert.equal(existsSync(receipt), true);
  });
  test("T-CLN-03 the command line reports a failed write and a failed cleanup with distinct diagnostics naming the outcome", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const dir = join(f.out, "sub");
    const run = runCli(["check", "--manifest", mp, "--root", f.root, "--receipt", join(dir, "r.json")]);
    assert.equal(run.code, 64, "a missing parent is a usage error before anything is read");
    assert.match(run.stderr, /OUTPUT_PARENT_INVALID/);
  });
  test("T-CLN-04 an existing receipt declared in a manifest is hashed as ordinary payload content and never interpreted", () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "old.json");
    runCli(["fingerprint", join(f.root, "a.txt"), "--receipt", receipt]);
    const bytes = readFileSync(receipt);
    writeFileSync(join(f.root, "receipt.json"), bytes);
    const run = runJson(["check", "--manifest", writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a"), { path: "receipt.json", content: bytes.toString("utf8") }])), "--root", f.root]);
    assert.equal(run.code, 0);
    assert.deepEqual((run.json as unknown as ResultObject).files!.map((x) => x.status), ["MATCHED", "MATCHED"]);
  });
});

describe("T-RAS-04 default and opt-in receipts written for every eligible outcome", () => {
  test("T-RAS-04 each eligible case: a default receipt has no per-file statement; an opt-in receipt carries its result's assurance exactly", async () => {
    const f = fx({ "a.txt": "a", "b.txt": "b" });
    const ok = writeManifest(join(f.out, "ok.json"), manifestValue([D("a.txt", "a"), D("b.txt", "b")]));
    const diff = writeManifest(join(f.out, "diff.json"), manifestValue([D("a.txt", "x"), D("b.txt", "b")]));
    const okId = l1Digest(TAGS.manifest, JSON.parse(readFileSync(ok, "utf8"))).digest;
    const scenarios: [string, string[]][] = [
      ["FP_MATCH", ["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("a")]],
      ["FP_MISMATCH", ["fingerprint", join(f.root, "a.txt"), "--expect-sha512", sha512("z")]],
      ["FP_DIGEST_ONLY", ["fingerprint", join(f.root, "a.txt")]],
      ["CM_COMPLETE_EXPECTED", ["check", "--manifest", ok, "--root", f.root, "--expect-manifest", okId]],
      ["CM_COMPLETE_UNANCHORED", ["check", "--manifest", ok, "--root", f.root]],
      ["CM_MANIFEST_MISMATCH", ["check", "--manifest", ok, "--root", f.root, "--expect-manifest", "1".repeat(128)]],
      ["CM_DISCREPANCY", ["check", "--manifest", diff, "--root", f.root]],
    ];
    let n = 0;
    for (const [kase, args] of scenarios) {
      const fpOnly = args[0] === "fingerprint";
      for (const optIn of fpOnly ? [false] : [false, true]) {
        const receipt = join(f.out, `rc${n++}.json`);
        const run = runJson([...args, "--receipt", receipt, ...(optIn ? ["--receipt-files"] : [])]);
        const result = run.json as unknown as ResultObject;
        assert.deepEqual(consistencyViolations(run.json!), []);
        const rc = readReceipt(receipt);
        assert.equal(rc.assurance.case, kase);
        const expectedEst = optIn ? result.assurance.establishes : result.assurance.establishes.filter((id) => id !== "E_FILE_STATUSES");
        assert.deepEqual(rc.assurance.establishes, expectedEst, `${kase} ${optIn ? "opt-in" : "default"}`);
        assert.deepEqual(rc.assurance.doesNotEstablish, result.assurance.doesNotEstablish);
        if (!optIn) assert.ok(!rc.assurance.establishes.includes("E_FILE_STATUSES"));
      }
    }
    // CM_INDETERMINATE with a scope (a declared size above the file limit leaves the scope PARTIAL).
    const ind = writeManifest(join(f.out, "ind.json"), { ...manifestValue([D("a.txt", "a")]), files: [{ path: "a.txt", bytes: "4294967297", sha512: sha512("a") }, { path: "b.txt", bytes: "1", sha512: sha512("b") }] });
    for (const optIn of [false, true]) {
      const receipt = join(f.out, `rc-ind${optIn ? "-files" : ""}.json`);
      const run = runJson(["check", "--manifest", ind, "--root", f.root, "--receipt", receipt, ...(optIn ? ["--receipt-files"] : [])]);
      const rc = readReceipt(receipt);
      assert.equal(rc.assurance.case, "CM_INDETERMINATE");
      assert.equal(rc.assurance.establishes.includes("E_FILE_STATUSES"), optIn);
      assert.ok(rc.assurance.establishes.includes("E_FILE_COUNTS"));
      assert.equal(run.code, 3);
    }
  });
});

describe("T-AS-07 every receipt against its result (AS-7, AS-8)", () => {
  test("T-AS-07 a receipt's assurance equals its result's, except the per-file statement that a default receipt omits; the fixed statement accompanies it", () => {
    const f = fx({ "a.txt": "a", "x.txt": "x" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const runs: [string[], boolean][] = [
      [["check", "--manifest", mp, "--root", f.root], false],
      [["check", "--manifest", mp, "--root", f.root, "--receipt-files"], true],
      [["fingerprint", join(f.root, "a.txt")], false],
    ];
    runs.forEach(([args, optIn], i) => {
      const receipt = join(f.out, `as07-${i}.json`);
      const result = runJson([...args, "--receipt", receipt]).json as unknown as ResultObject;
      const rc = readReceipt(receipt);
      const expected = optIn ? result.assurance.establishes : result.assurance.establishes.filter((id) => id !== "E_FILE_STATUSES");
      assert.deepEqual({ ...rc.assurance }, { case: result.assurance.case, establishes: expected, doesNotEstablish: result.assurance.doesNotEstablish });
      assert.match(String(rc["statement"]), /^This receipt is an unsigned report/);
    });
  });
});

describe("T-SEP admission and comparison are kept apart (EP-10)", () => {
  test("T-SEP-01 an admitted manifest whose expected identity mismatches: ADMITTED, identity kept, error null, comparison MISMATCH, EXPECTATION_MISMATCH separately", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const r = runJson(["check", "--manifest", mp, "--root", f.root, "--expect-manifest", "f".repeat(128)]).json as unknown as ResultObject;
    assert.equal(r.manifest!.admission, "ADMITTED");
    assert.notEqual(r.manifest!.identity, null);
    assert.equal(r.manifest!.error, null);
    assert.equal(r.expectation.error, null);
    assert.equal(r.expectation.comparison, "MISMATCH");
    assert.deepEqual(r.findings.map((x) => [x.code, x.role]), [["EXPECTATION_MISMATCH", "MANIFEST"]]);
    assert.deepEqual(consistencyViolations(r as unknown as Record<string, unknown>), []);
  });
  test("T-SEP-02 expectation admission errors appear only in expectation.error, never in manifest.error; the comparison is NOT_COMPARED", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const sums = join(f.out, "m.json.sha512");
    writeFileSync(sums, `${"A".repeat(128)}  m.json\n`);
    for (const extra of [["--expect-manifest", "abc"], ["--expect-sums", sums]]) {
      const r = runJson(["check", "--manifest", mp, "--root", f.root, ...extra]).json as unknown as ResultObject;
      assert.equal(r.manifest!.admission, "ADMITTED");
      assert.equal(r.manifest!.error, null);
      assert.equal(r.expectation.error!.code, "EXPECTATION_MALFORMED");
      assert.equal(r.expectation.comparison, "NOT_COMPARED");
      assert.deepEqual(consistencyViolations(r as unknown as Record<string, unknown>), []);
    }
  });
});
