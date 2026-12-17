/**
 * Receipts (T-RCP, section 15.2); receipt invalidation (T-CLN: a failed receipt step is FAILED and has no identity; it
 * acts only through the descriptor of the file it created, truncating that object to zero bytes, and never reopens,
 * renames or deletes a path; a completed receipt is never truncated; residual files fail consumer validation, RE-10;
 * negative controls show each check would catch the defect it guards against); default and opt-in receipts for every
 * eligible outcome (T-RAS-04); and the separation of admission and comparison (T-SEP, EP-10).
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { TAGS } from "../src/core/vocabulary.ts";
import type { ResultObject } from "../src/core/objects.ts";
import { checkRun, type RunOutcome } from "../src/core/run.ts";
import { exitCodeFor } from "../src/core/outcome.ts";
import { decodeText, parseJsonText } from "../src/core/text.ts";
import { createAdapterForTests, type Adapter, type FsOps } from "../src/node/fs-adapter.ts";
import { l1Digest } from "../src/node/identity.ts";
import { CHECKED_AT, PLATFORM, VERIFIER, WINDOWS, drive, errno, faultyAdapter, fixture, manifestValue, pathText, runBuild, runCli, runJson, sha512, testBuild, writeManifest, type FaultPlan, type Fixture, type Tree } from "./support/harness.ts";
import { consistencyViolations, validateReceipt } from "./support/schema.ts";

/**
 * RE-10 as a consumer applies it, given the identity a WRITTEN result reported: non-empty; UTF-8 strict JSON (nesting at
 * most 16); the closed receipt schema; exactly its JCS-WW text and one LF; and that L1 identity under the receipt tag.
 */
function consumerAccepts(bytes: Uint8Array, expected: string): boolean {
  if (bytes.length === 0) return false;
  const text = decodeText(bytes);
  if (!text.ok) return false;
  const parsed = parseJsonText(text.text, 16);
  if (!parsed.ok) return false;
  try {
    validateReceipt(parsed.value);
    const { canonical, digest } = l1Digest(TAGS.receipt, parsed.value);
    return Buffer.from(bytes).equals(Buffer.from(`${canonical}\n`, "utf8")) && digest === expected;
  } catch {
    return false;
  }
}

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
  test("T-RCP-03 the write or the synchronization fails after creation: the created file is invalidated to zero bytes, not removed; FAILED; exit 73 (Y09, Y10)", async () => {
    for (const [content, op] of [["a", "sync"], ["different", "sync"], ["a", "writeAll"]] as const) {
      const f = fx({ "a.txt": "a" });
      const receipt = join(f.out, "r.json");
      const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", content)]), receipt, { fail: (c) => (c.op === op && c.n === 0 ? errno("EIO") : null) });
      assert.deepEqual(r.receipt, { status: "FAILED", identity: null });
      assert.equal(o.receiptResidual, "INVALIDATED");
      assert.equal(statSync(receipt).size, 0, "the created file remains, emptied through its own descriptor");
      assert.equal(exitCodeFor(r.outcome, o.receiptWriteFailed), 73);
    }
  });
  test("T-RCP-04 a file appears at the path before creation: FAILED; exit 73; nothing created, overwritten or invalidated", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, { before: (c) => { if (c.op === "createExclusive") writeFileSync(receipt, "someone else's file"); } });
    assert.equal(r.receipt.status, "FAILED");
    assert.equal(o.receiptResidual, "NONE");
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

describe("T-CLN receipt invalidation (RE-4, RE-8, RE-10, RE-11, LC-5)", () => {
  const sizeOf = (p: string): number | null => (existsSync(p) ? statSync(p).size : null);
  /** The operations of the receipt step on `file`, in order, from its exclusive creation on. */
  const step = (log: string[], file: string): string[] => {
    const ops = log.filter((l) => l.endsWith(` ${pathText(file)}`)).map((l) => l.slice(0, l.indexOf(" ")));
    return ops.slice(ops.indexOf("createExclusive"));
  };
  const effect = (path: string, bytes: Uint8Array): Parameters<Adapter["perform"]>[0] => ({ op: "WRITE_RECEIPT", layer: "fs", path, bytes, interruptible: false, stage: "RECEIPT" });

  test("T-CLN-01 a failed synchronization whose invalidation also fails: FAILED, no identity, residual NOT_INVALIDATED (the written bytes remain), exit 73", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, { fail: (c) => (c.op === "sync" || c.op === "truncate" ? errno("EIO") : null) });
    assert.deepEqual(r.receipt, { status: "FAILED", identity: null });
    assert.equal(o.receiptResidual, "NOT_INVALIDATED");
    assert.ok(sizeOf(receipt)! > 0, "the written bytes remain because the truncation failed");
    assert.equal(exitCodeFor(r.outcome, o.receiptWriteFailed), 73);
  });
  test("T-CLN-02 invalidation acts only on the created object: after the receipt was moved away and another file put at its path, that file is untouched and the created object is emptied", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const moved = join(f.out, "moved.json");
    const log: string[] = [];
    let staged = false;
    const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, {
      log,
      before: (c) => {
        if (c.op === "sync" && !staged) {
          staged = true;
          renameSync(receipt, moved);
          writeFileSync(receipt, "substituted");
        }
      },
      fail: (c) => (c.op === "sync" && c.n === 0 ? errno("EIO") : null),
    });
    assert.equal(r.receipt.status, "FAILED");
    assert.equal(o.receiptResidual, "INVALIDATED");
    assert.equal(readFileSync(receipt, "utf8"), "substituted", "the file now at the path is untouched");
    assert.equal(sizeOf(moved), 0, "the object the verifier created was emptied where it now is");
    assert.deepEqual(step(log, receipt), ["createExclusive", "writeAll", "sync", "truncate", "sync", "close"], "after creation only descriptor operations");
  });
  test("T-CLN-03 a receipt path whose parent is missing is a usage error before any input is read", () => {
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
  test("T-CLN-05 invalidation is not redirected by a substituted parent directory: a same-named file behind a link that replaced the destination directory is untouched", async () => {
    const f = fx({ "a.txt": "a" });
    const dest = join(f.out, "dest");
    const other = join(f.out, "other");
    mkdirSync(dest);
    mkdirSync(other);
    writeFileSync(join(other, "r.json"), "victim");
    const receipt = join(dest, "r.json");
    let staged = "not attempted";
    const { o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, {
      before: (c) => {
        if (c.op !== "sync" || staged !== "not attempted") return;
        try {
          renameSync(dest, `${dest}.moved`);
          symlinkSync(other, dest, WINDOWS ? "junction" : "dir");
          staged = "staged";
        } catch (e) {
          staged = `refused while the receipt is open: ${(e as NodeJS.ErrnoException).code ?? "error"}`;
        }
      },
      fail: (c) => (c.op === "sync" && c.n === 0 ? errno("EIO") : null),
    });
    assert.equal(o.receiptResidual, "INVALIDATED");
    assert.equal(readFileSync(join(other, "r.json"), "utf8"), "victim", `the file behind the link is untouched (${staged})`);
    assert.equal(sizeOf(staged === "staged" ? join(`${dest}.moved`, "r.json") : receipt), 0, "the created object was emptied");
  });
  test("T-CLN-06 closing fails after the write and the synchronization: FAILED (never WRITTEN), residual UNCERTAIN, the file is not truncated, exit 73", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const log: string[] = [];
    const { r, o } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, { log, fail: (c) => (c.op === "close" ? errno("EIO") : null) });
    assert.deepEqual(r.receipt, { status: "FAILED", identity: null });
    assert.equal(o.receiptResidual, "UNCERTAIN");
    assert.ok(sizeOf(receipt)! > 0, "nothing is truncated through a descriptor that is no longer trusted");
    assert.deepEqual(step(log, receipt), ["createExclusive", "writeAll", "sync", "close"]);
    assert.equal(exitCodeFor(r.outcome, o.receiptWriteFailed), 73);
  });
  test("T-CLN-07 a completed receipt: exactly create, write, synchronize and close; never truncated; consumer validation accepts it with the reported identity (positive control)", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const log: string[] = [];
    const { r } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt, { log });
    assert.equal(r.receipt.status, "WRITTEN");
    assert.deepEqual(step(log, receipt), ["createExclusive", "writeAll", "sync", "close"]);
    assert.equal(consumerAccepts(readFileSync(receipt), r.receipt.identity!.digest), true);
  });
  test("T-CLN-08 consumer validation (RE-10) rejects zero-byte, partial, malformed and altered receipts and a wrong identity", async () => {
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt);
    const good = readFileSync(receipt);
    const id = r.receipt.identity!.digest;
    assert.equal(consumerAccepts(good, id), true);
    assert.equal(consumerAccepts(new Uint8Array(0), id), false, "zero bytes");
    for (let n = 1; n < good.length; n++) assert.equal(consumerAccepts(good.subarray(0, n), id), false, `the first ${n} bytes`);
    const text = good.toString("utf8");
    const value = JSON.parse(text) as Record<string, unknown>;
    const variants: [string, string][] = [
      ["no final LF", text.slice(0, -1)],
      ["CRLF", `${text.slice(0, -1)}\r\n`],
      ["trailing space", `${text.slice(0, -1)} \n`],
      ["leading BOM", `${String.fromCharCode(0xfeff)}${text}`],
      ["pretty-printed", `${JSON.stringify(value, null, 2)}\n`],
      ["members reordered", `${JSON.stringify(Object.fromEntries(Object.entries(value).reverse()))}\n`],
      ["duplicate member", text.replace("{", '{"type":"x",')],
      ["extra member", `${JSON.stringify({ ...value, extra: "1" })}\n`],
      ["altered value", text.replace('"0.1"', '"0.2"')],
    ];
    for (const [name, v] of variants) assert.equal(consumerAccepts(Buffer.from(v, "utf8"), id), false, name);
    assert.equal(consumerAccepts(good, "0".repeat(128)), false, "another expected identity");
  });
  test("T-CLN-09 negative controls: a path-based invalidation, a truncation after completion and a lax consumer check are each caught", async () => {
    const BYTES = Buffer.from('{"receipt":"negative control"}\n');
    /** The real receipt step, or one of two defects RE-4 forbids, with an optional substitution before a failing sync. */
    const adapterWith = (o: { defect?: "reopen" | "after-close" | undefined; failSync?: boolean; stage?: (p: string) => void }): Adapter =>
      createAdapterForTests((real: FsOps): FsOps => ({
        ...real,
        createExclusiveSync: (p) => {
          const rf = real.createExclusiveSync(p);
          const path = pathText(p);
          let syncs = 0;
          return {
            writeAll: (b) => rf.writeAll(b),
            sync: () => {
              if (syncs++ === 0) {
                o.stage?.(path);
                if (o.failSync) throw errno("EIO");
              }
              rf.sync();
            },
            truncate: o.defect === "reopen" ? () => truncateSync(path, 0) : () => rf.truncate(),
            close: o.defect === "after-close" ? () => { rf.close(); truncateSync(path, 0); } : () => rf.close(),
          };
        },
      }));
    const substitutedSurvives = async (defect?: "reopen"): Promise<boolean> => {
      const f = fx({});
      const receipt = join(f.out, "r.json");
      await adapterWith({ defect, failSync: true, stage: () => { renameSync(receipt, join(f.out, "moved.json")); writeFileSync(receipt, "substituted"); } }).perform(effect(receipt, BYTES), { aborted: false });
      return readFileSync(receipt, "utf8") === "substituted";
    };
    assert.equal(await substitutedSurvives(), true, "the real invalidation leaves a substituted file untouched");
    assert.equal(await substitutedSurvives("reopen"), false, "a path-based invalidation would empty it, and this check catches that");
    const completedSurvives = async (defect?: "after-close"): Promise<boolean> => {
      const f = fx({});
      const receipt = join(f.out, "r.json");
      const w = await adapterWith({ defect }).perform(effect(receipt, BYTES), { aborted: false });
      return (w as { kind: string }).kind === "WRITTEN" && readFileSync(receipt).equals(BYTES);
    };
    assert.equal(await completedSurvives(), true, "the real step never truncates a completed receipt");
    assert.equal(await completedSurvives("after-close"), false, "a truncation after completion would empty it, and this check catches that");
    const f = fx({ "a.txt": "a" });
    const receipt = join(f.out, "r.json");
    const { r } = await checkReceipt(f, manifestValue([D("a.txt", "a")]), receipt);
    const pretty = Buffer.from(`${JSON.stringify(JSON.parse(readFileSync(receipt, "utf8")), null, 2)}\n`);
    const lax = (b: Uint8Array): boolean => {
      try {
        JSON.parse(Buffer.from(b).toString("utf8"));
        return true;
      } catch {
        return false;
      }
    };
    assert.equal(lax(pretty), true, "a lax check accepts a non-canonical file");
    assert.equal(consumerAccepts(pretty, r.receipt.identity!.digest), false, "RE-10 rejects it");
  });
  test("T-CLN-10 the command line names the residual, and reports a failed invalidation or an uncertain completion with RECEIPT_CLEANUP_FAILED (test builds)", () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const adapterFile = "packages/evidence-integrity/src/node/fs-adapter.ts";
    const failWrite = { file: adapterFile, from: "      file.writeAll(bytes);", to: '      file.writeAll(bytes);\n      throw new Error("injected write failure");' };
    const failTruncate = { file: adapterFile, from: "        file.truncate();", to: '        throw new Error("injected truncate failure");' };
    const failClose = { file: adapterFile, from: '      file.close();\n    } catch {\n      return { kind: "FAILED", residual: "UNCERTAIN" };', to: '      file.close();\n      throw new Error("injected close failure");\n    } catch {\n      return { kind: "FAILED", residual: "UNCERTAIN" };' };
    const cases = [
      { residual: "INVALIDATED", build: testBuild([failWrite]), cleanupFailed: false, empty: true },
      { residual: "NOT_INVALIDATED", build: testBuild([failWrite, failTruncate]), cleanupFailed: true, empty: false },
      { residual: "UNCERTAIN", build: testBuild([failClose]), cleanupFailed: true, empty: false },
    ];
    try {
      for (const [i, c] of cases.entries()) {
        const receipt = join(f.out, `r${i}.json`);
        const run = runBuild(c.build.cli, ["check", "--manifest", mp, "--root", f.root, "--json", "--receipt", receipt]);
        assert.equal(run.code, 73, c.residual);
        assert.match(run.stderr, new RegExp(`RECEIPT_WRITE_FAILED outcome=SUCCESS residual=${c.residual}\\n`), c.residual);
        assert.equal(/RECEIPT_CLEANUP_FAILED/.test(run.stderr), c.cleanupFailed, c.residual);
        assert.equal((JSON.parse(run.stdout) as ResultObject).receipt.status, "FAILED");
        assert.equal(statSync(receipt).size === 0, c.empty, c.residual);
      }
    } finally {
      for (const c of cases) c.build.cleanup();
    }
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
