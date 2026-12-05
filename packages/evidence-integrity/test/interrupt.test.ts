/**
 * Interruption (T-INT, LC-5), the EVALUATION boundary (T-BND: entry into EVALUATION decides what a result accounts for)
 * and interruption assurance (T-IAS: completed definitive, completed indeterminate and not-completed checks are kept
 * apart). Interrupt requests are injected at exact effects through the L6 driver; one Linux test sends a real SIGINT to
 * the command line.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { VECTOR_FILE_SHA512 } from "../src/core/constants.ts";
import type { ResultObject } from "../src/core/objects.ts";
import type { Effect } from "../src/core/observations.ts";
import { exitCodeFor } from "../src/core/outcome.ts";
import { checkRun, fingerprintRun, vectorsRun, type RunOutcome } from "../src/core/run.ts";
import { ESTABLISHES } from "../src/core/vocabulary.ts";
import { createProductionAdapter } from "../src/node/fs-adapter.ts";
import { CHECKED_AT, CLI, PLATFORM, ROOT, VERIFIER, WINDOWS, drive, errno, faultyAdapter, fixture, manifestValue, sha512, writeManifest, type DriveOptions, type FaultPlan, type Fixture, type Tree } from "./support/harness.ts";
import { assertCountInvariants } from "./support/assertions.ts";
import { validateRun } from "./support/schema.ts";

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
const codes = (r: ResultObject): string[] => r.findings.map((x) => `${x.code}${x.path === null ? "" : ` ${x.path}`}${x.reason === null ? "" : ` ${x.reason}`}`);

async function checkInterrupted(f: Fixture, manifest: unknown, o: DriveOptions & { receipt?: string; plan?: FaultPlan; manifestPath?: string } = {}): Promise<{ r: ResultObject; effects: Effect[] }> {
  const manifestPath = o.manifestPath ?? writeManifest(join(f.out, "manifest.json"), manifest);
  const receipt = o.receipt === undefined ? null : { path: o.receipt, files: false, time: false };
  const { outcome, effects } = await drive(checkRun({ manifestPath, rootPath: f.root, expectation: { source: "NONE" }, receipt, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { ...o, ...(o.plan ? { adapter: faultyAdapter(o.plan) } : {}) });
  const r = (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
  assertCountInvariants(r);
  return { r, effects };
}
const nth = (op: string, n: number): ((e: Effect) => boolean) => {
  let seen = 0;
  return (e) => e.op === op && seen++ === n;
};

describe("T-INT interruption (LC-5)", () => {
  test("T-INT-01 an interrupt during evaluation after a fixed number of files: ABORTED; decided statuses kept; NOT_CHECKED for the rest; PARTIAL; exit 130", async () => {
    const f = fx({ "a.txt": "a", "b.txt": "b", "c.txt": "c", "d.txt": "d" });
    const { r } = await checkInterrupted(f, manifestValue(["a.txt", "b.txt", "c.txt", "d.txt"].map((p) => D(p, p[0]!))), { interruptBefore: nth("OBSERVE_FILE", 2) });
    assert.deepEqual(r.files!.map((x) => x.status), ["MATCHED", "MATCHED", "NOT_CHECKED", "NOT_CHECKED"]);
    assert.equal(r.findings[0]!.code, "ABORTED");
    assert.equal(r.coverage!.scope, "PARTIAL");
    assert.equal(r.outcome, "INTERRUPTED");
    assert.equal(exitCodeFor(r.outcome, false), 130);
  });
  test("T-INT-02 an interrupt during enumeration: scope NOT_EVALUATED; counts null; exit 130", async () => {
    const { r } = await checkInterrupted(fx({ "a.txt": "a" }), manifestValue([D("a.txt", "a")]), { interruptBefore: (e) => e.op === "ENUMERATE" });
    assert.deepEqual([r.coverage!.scope, r.coverage!.counts, r.files, r.outcome], ["NOT_EVALUATED", null, null, "INTERRUPTED"]);
  });
  test("T-INT-03 an interrupt with a receipt requested: no receipt file; receipt NOT_ELIGIBLE", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r } = await checkInterrupted(f, manifestValue([D("a.txt", "a")]), { receipt, interruptBefore: nth("OBSERVE_FILE", 0) });
    assert.equal(r.receipt.status, "NOT_ELIGIBLE");
    assert.equal(existsSync(receipt), false);
  });
  test("T-INT-04 an interrupt after a definitive difference was found: exit 130 (Y08)", async () => {
    const f = fx({ "a.txt": "x", "b.txt": "b" });
    const { r } = await checkInterrupted(f, manifestValue([D("a.txt", "y"), D("b.txt", "b")]), { interruptBefore: nth("OBSERVE_FILE", 1) });
    assert.equal(r.files![0]!.status, "CONTENT_MISMATCH");
    assert.equal(exitCodeFor(r.outcome, false), 130);
  });
  test("T-INT-05 one request after EVALUATION has completed is deferred: complete result and receipt; the run's own exit code; no ABORTED", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r } = await checkInterrupted(f, manifestValue([D("a.txt", "a")]), { receipt, interruptBefore: (e) => e.stage === "RECEIPT" });
    assert.equal(r.outcome, "SUCCESS");
    assert.ok(!codes(r).includes("ABORTED"));
    assert.equal(r.receipt.status, "WRITTEN");
    assert.ok(existsSync(receipt));
  });
  test("T-INT-06 FINGERPRINT interrupted while reading: NOT_CHECKED; exit 130", async () => {
    const f = fx({ "big.bin": "z".repeat(3 * 1048576) });
    const controller = new AbortController();
    const { outcome } = await drive(fingerprintRun({ target: join(f.root, "big.bin"), expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), {
      controller, adapter: faultyAdapter({ before: (c) => { if (c.op === "read" && c.n === 1) controller.abort(); } }),
    });
    const r = (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
    assert.deepEqual([r.fingerprint!.status, r.fingerprint!.descriptor, r.assurance.case, exitCodeFor(r.outcome, false)], ["NOT_CHECKED", null, "FP_INTERRUPTED", 130]);
  });
  test("T-INT-07 a second request during the receipt step: the step is one synchronous task, so a request is handled before it began or after it ended, never on a half-written receipt; the handler performs no file-system operation", async () => {
    const f = fx({ "a.txt": "a" });
    const bytes = Buffer.from(`{"receipt":"${"x".repeat(4096)}"}\n`);
    const writeEffect = (path: string): Extract<Effect, { op: "WRITE_RECEIPT" }> => ({ op: "WRITE_RECEIPT", layer: "fs", path, bytes, interruptible: false, stage: "RECEIPT" });
    const cases = [
      ["completed", createProductionAdapter(), bytes.length],
      ["failed and invalidated", faultyAdapter({ fail: (c) => (c.op === "sync" && c.n === 0 ? errno("EIO") : null) }), 0],
    ] as const;
    for (const [name, adapter, size] of cases) {
      const receipt = join(f.out, `${name.replaceAll(" ", "-")}.json`);
      const seen: (number | null)[] = [];
      // A task queued before the step, as a signal callback would be, runs only after the step has ended.
      setImmediate(() => seen.push(existsSync(receipt) ? statSync(receipt).size : null));
      const pending = adapter.perform(writeEffect(receipt), { aborted: false });
      seen.push(existsSync(receipt) ? statSync(receipt).size : null);
      await pending;
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(seen, [size, size], name);
    }
    const source = readFileSync(join(ROOT, "scripts", "evidence-verify.ts"), "utf8");
    const start = source.indexOf("function onSignal(): void {");
    const body = source.slice(start, source.indexOf("\n}\n", start)).split("\n").slice(1).map((l) => l.trim());
    assert.deepEqual(body, ["requests++;", "if (requests >= 2) process.exit(130);", "if (!deferred) controller.abort();"]);
    assert.deepEqual(Object.keys(createProductionAdapter()), ["perform"], "the adapter offers no hook a handler could call");
  });
  test("T-INT-08 a real SIGINT to the command line while it reads a large file: exit 130 and a marked result on standard output (Linux)", { skip: WINDOWS && "a child process on Windows cannot receive a catchable interrupt" }, async () => {
    const f = fx({ "a.txt": "a" });
    const big = join(f.root, "z.bin");
    writeFileSync(big, "");
    truncateSync(big, 2 ** 31);
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a"), { path: "z.bin", content: "", bytes: (2 ** 31).toString(), sha512: "0".repeat(128) }]));
    const child = spawn(process.execPath, [CLI, "check", "--manifest", mp, "--root", f.root, "--json"], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    setTimeout(() => child.kill("SIGINT"), 1500);
    const code = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    assert.equal(code, 130);
    const r = JSON.parse(out) as ResultObject;
    assert.equal(r.outcome, "INTERRUPTED");
    assert.deepEqual(r.files!.map((x) => x.status), ["MATCHED", "NOT_CHECKED"]);
  });
});

describe("T-BND entry into EVALUATION is the boundary for content evaluation (LC-1, LC-3)", () => {
  test("T-BND-01 an interrupt immediately before entry into EVALUATION: NOT_EVALUATED; counts, exclusions and files null; complete false; no classification", async () => {
    const f = fx({ "a.txt": "a", "extra.txt": "e" });
    const { r } = await checkInterrupted(f, manifestValue([D("a.txt", "a")], { sidecarPaths: ["s.sig"] }), { interruptBefore: (e) => e.op === "ROOT_STABLE" && e.stage === "ENUMERATION" });
    assert.deepEqual([r.coverage!.scope, r.coverage!.complete, r.coverage!.counts, r.coverage!.exclusions, r.files], ["NOT_EVALUATED", false, null, null, null]);
    assert.deepEqual(codes(r), ["ABORTED"]);
    assert.ok(r.assurance.doesNotEstablish.includes("N_INPUT_CONTENT"));
    assert.ok(!r.assurance.establishes.includes("E_FILE_COUNTS"));
  });
  test("T-BND-02 an interrupt immediately after entry into EVALUATION: PARTIAL; every file NOT_CHECKED; exclusions notChecked; classification performed", async () => {
    const f = fx({ "a.txt": "a", "b.txt": "b", "extra.txt": "e" });
    const value = manifestValue([D("a.txt", "a"), D("b.txt", "b")], { selfPath: "m.json", sidecarPaths: ["s.sig"] });
    const mp = join(f.root, "m.json");
    writeFileSync(mp, `${JSON.stringify(value, null, 2)}\n`);
    const { r } = await checkInterrupted(f, null, { manifestPath: mp, interruptBefore: (e) => e.stage === "EVALUATION" });
    assert.equal(r.coverage!.scope, "PARTIAL");
    assert.deepEqual(r.files!.map((x) => x.status), ["NOT_CHECKED", "NOT_CHECKED"]);
    assert.deepEqual(r.coverage!.exclusions, { declared: "2", present: "0", absent: "0", notRegular: "0", contentDiffers: "0", unreadable: "0", notChecked: "2" });
    assert.ok(codes(r).includes("EXTRA_FILE extra.txt"));
    assert.ok(r.assurance.establishes.includes("E_FILE_COUNTS") && r.assurance.establishes.includes("E_INTERRUPTED"));
  });
  test("T-BND-03 root invalidation after enumeration: INDETERMINATE, NOT_EVALUATED, no classification; an eligible receipt that implies no evaluation", async () => {
    const f = fx({ "a.txt": "a", "extra.txt": "e" });
    const receipt = join(f.out, "r.json");
    let n = 0;
    const { r } = await checkInterrupted(f, manifestValue([D("a.txt", "a")]), { receipt, plan: { realpath: (c, real) => (c.path === f.root.replaceAll("\\", "/") && ++n === 2 ? Buffer.from("moved") : real) } });
    assert.deepEqual([r.outcome, r.coverage!.scope, r.files], ["INDETERMINATE", "NOT_EVALUATED", null]);
    assert.deepEqual(codes(r), ["SCOPE_ROOT_CHANGED"]);
    assert.equal(r.receipt.status, "WRITTEN");
    const rc = JSON.parse(readFileSync(receipt, "utf8")) as { assurance: { establishes: string[]; doesNotEstablish: string[] } };
    assert.deepEqual(rc.assurance.establishes, ["E_MANIFEST_IDENTITY"]);
    assert.ok(rc.assurance.doesNotEstablish.includes("N_INPUT_CONTENT") && rc.assurance.doesNotEstablish.includes("N_UNRESOLVED"));
  });
  test("T-BND-04 an unreadable directory seen during enumeration, then a refusal: no classification finding in the NOT_EVALUATED result", async () => {
    const f = fx({ d: { "x.txt": "x" }, z: { "y.txt": "y" } });
    const { r } = await checkInterrupted(f, manifestValue([D("d/x.txt", "x")]), {
      plan: { fail: (c) => (c.op === "readNames" && c.path.endsWith("/d") ? errno("EACCES") : null), stats: (c, s) => (c.op === "lstat" && c.path.endsWith("/z/y.txt") ? { ...s, ino: 0n, isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false } : s) },
    });
    assert.deepEqual(codes(r), ["IDENTITY_UNAVAILABLE z/y.txt"]);
    assert.equal(r.coverage!.scope, "NOT_EVALUATED");
  });
  test("T-BND-05 FINGERPRINT interrupted before EVALUATION (sums file) is NOT_EVALUATED; after it (target) NOT_CHECKED; both FP_INTERRUPTED", async () => {
    const f = fx({ "a.txt": "a" });
    const sums = join(f.out, "a.txt.sha512");
    writeFileSync(sums, `${sha512("a")}  a.txt\n`);
    const run = async (when: (e: Effect) => boolean): Promise<ResultObject> => {
      const { outcome } = await drive(fingerprintRun({ target: join(f.root, "a.txt"), expectation: { source: "SUMS_FILE", path: sums }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { interruptBefore: when });
      return (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
    };
    const before = await run((e) => e.op === "READ_INPUT");
    const after = await run((e) => e.op === "OBSERVE_TARGET");
    assert.deepEqual([before.fingerprint!.status, before.assurance.case, after.fingerprint!.status, after.assurance.case], ["NOT_EVALUATED", "FP_INTERRUPTED", "NOT_CHECKED", "FP_INTERRUPTED"]);
  });
});

describe("T-IAS interruption assurance: completed definitive, completed indeterminate and not-completed checks", () => {
  test("T-IAS-01 an interrupted check keeps a completed definitive and a completed indeterminate status; only the rest is NOT_CHECKED", async () => {
    const f = fx({ "a.txt": "x", "b.txt": "b", "c.txt": "c", "d.txt": "d" });
    const { r } = await checkInterrupted(f, manifestValue([D("a.txt", "y"), D("b.txt", "b"), D("c.txt", "c"), D("d.txt", "d")]), {
      plan: { fail: (c) => (c.op === "openRead" && c.path.endsWith("/b.txt") ? errno("EBUSY") : null) },
      interruptBefore: nth("OBSERVE_FILE", 2),
    });
    assert.deepEqual(r.files!.map((x) => `${x.status}${x.reason === null ? "" : ` ${x.reason}`}`), ["CONTENT_MISMATCH", "UNREADABLE BUSY", "NOT_CHECKED", "NOT_CHECKED"]);
    const text = ESTABLISHES.find(([id]) => id === "E_INTERRUPTED")![2];
    assert.match(text, /whether definitive or indeterminate/);
    assert.match(text, /not attempted, or they were abandoned/);
    assert.doesNotMatch(text, /no bytes were read|were not read|unread/i);
  });
  test("T-IAS-02 a file abandoned mid-read is NOT_CHECKED (its bytes discarded), never described as unread", async () => {
    const f = fx({ "a.bin": "q".repeat(2 * 1048576 + 5) });
    const controller = new AbortController();
    const { r } = await checkInterrupted(f, manifestValue([{ path: "a.bin", content: "q".repeat(2 * 1048576 + 5) }]), {
      controller, plan: { before: (c) => { if (c.op === "read" && c.path.endsWith("/a.bin") && c.n === 1) controller.abort(); } },
    });
    assert.deepEqual([r.files![0]!.status, r.files![0]!.content, r.outcome], ["NOT_CHECKED", "NOT_EVALUATED", "INTERRUPTED"]);
  });
  test("T-IAS-03 an interrupted conformance run: total = passed + failed + notRun, notRun above zero, outcome INTERRUPTED", async () => {
    const { outcome } = await drive(vectorsRun({ vectorPath: join(ROOT, "conformance", "wwip-vectors-0.1.json"), pin: VECTOR_FILE_SHA512, verifier: VERIFIER }), { interruptBefore: nth("DIGEST", 3) });
    const run = (outcome as Extract<RunOutcome, { kind: "RUN" }>).run;
    validateRun(JSON.parse(JSON.stringify(run)));
    assert.equal(run.outcome, "INTERRUPTED");
    assert.equal(run.counts!.passed, "3");
    assert.equal(run.counts!.failed, "0");
    assert.equal(BigInt(run.counts!.total), BigInt(run.counts!.passed) + BigInt(run.counts!.notRun));
    assert.ok(BigInt(run.counts!.notRun) > 0n);
    assert.deepEqual(run.findings.map((x) => x.code), ["ABORTED"]);
  });
});
