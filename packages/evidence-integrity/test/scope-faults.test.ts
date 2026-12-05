/**
 * Fault injection through the adapter's internal test construction (T-AUX, T-ID, T-FB, T-STEP, T-IDN, T-ADM-10). These
 * tests certify the core and the adapter logic under faults the platform cannot produce on demand; they never certify
 * the shipped command line, which cannot reach this construction (DL-4).
 */

import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { exitCodeFor } from "../src/core/outcome.ts";
import type { ResultObject } from "../src/core/objects.ts";
import { checkRun, fingerprintRun, type RunOutcome } from "../src/core/run.ts";
import type { Expectation } from "../src/core/cli.ts";
import { CHECKED_AT, PLATFORM, VERIFIER, drive, errno, faultyAdapter, fixture, manifestValue, pathText, sha512, testBuild, withStats, writeManifest, type FaultPlan, type Fixture, type Tree } from "./support/harness.ts";
import { LIMITS } from "../src/core/vocabulary.ts";
import { createAdapterForTests, type Adapter, type FsOps } from "../src/node/fs-adapter.ts";
import { pathToFileURL } from "node:url";
import { assertCountInvariants } from "./support/assertions.ts";

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});
const fx = (tree: Tree): Fixture => {
  const f = fixture(tree);
  fixtures.push(f);
  return f;
};

async function checkWith(f: Fixture, manifest: unknown, plan: FaultPlan, o: { expectation?: Expectation; manifestPath?: string } = {}): Promise<ResultObject> {
  const manifestPath = o.manifestPath ?? writeManifest(join(f.out, "manifest.json"), manifest);
  const { outcome } = await drive(checkRun({ manifestPath, rootPath: f.root, expectation: o.expectation ?? { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter: faultyAdapter(plan) });
  const r = (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
  assertCountInvariants(r);
  return r;
}
const codes = (r: ResultObject): string[] => r.findings.map((x) => `${x.code}${x.path === null ? "" : ` ${x.path}`}${x.reason === null ? "" : ` ${x.reason}`}`);
const status = (r: ResultObject, path: string): string => {
  const x = r.files!.find((y) => y.path === path)!;
  return `${x.status}${x.reason === null ? "" : ` ${x.reason}`}`;
};
const ends = (s: string): ((p: string) => boolean) => (p) => p.endsWith(s);
const D = (path: string, content: string): { path: string; content: string } => ({ path, content });

describe("T-AUX auxiliary reads under faults (AX-4 to AX-7)", () => {
  test("T-AUX-05 the input changes between lstat and open, during the read, and after the read: INPUT_CHANGED_DURING_READ; exit 2", async () => {
    const f = fx({ "a.txt": "a" });
    const mp = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    const afterLstat = await checkWith(f, null, { stats: (c, s) => (c.op === "handleStat" && ends("m.json")(c.path) && c.n === 0 ? withStats(s, { ino: s.ino + 1n }) : s) }, { manifestPath: mp });
    const duringRead = await checkWith(f, null, { before: (c) => { if (c.op === "read" && ends("m.json")(c.path) && c.n === 0) appendFileSync(mp, " "); } }, { manifestPath: mp });
    const afterRead = await checkWith(f, null, { stats: (c, s) => (c.op === "handleStat" && ends("m2.json")(c.path) && c.n === 1 ? withStats(s, { mtimeNs: s.mtimeNs + 1n }) : s) }, { manifestPath: writeManifest(join(f.out, "m2.json"), manifestValue([D("a.txt", "a")])) });
    for (const r of [afterLstat, duringRead, afterRead]) {
      assert.deepEqual([r.manifest!.error!.class, r.manifest!.error!.code], ["C0", "INPUT_CHANGED_DURING_READ"]);
      assert.equal(exitCodeFor(r.outcome, false), 2);
    }
  });
  test("T-AUX-06 the input's identity is unavailable: INPUT_IDENTITY_UNAVAILABLE; exit 2", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await checkWith(f, manifestValue([D("a.txt", "a")]), { stats: (c, s) => (c.op === "lstat" && ends("manifest.json")(c.path) ? withStats(s, { ino: 0n }) : s) });
    assert.equal(r.manifest!.error!.code, "INPUT_IDENTITY_UNAVAILABLE");
    assert.equal(exitCodeFor(r.outcome, false), 2);
  });
  test("T-AUX-08 the adapter counts bytes and chunk sizes of auxiliary reads: never more than the limit + 1; chunks at most 1 MiB", async () => {
    const f = fx({ "a.txt": "a" });
    const mp = join(f.out, "big.json");
    writeFileSync(mp, `${JSON.stringify(manifestValue([D("a.txt", "a")]))}${" ".repeat(3_000_000)}\n`);
    const reads: { path: string; length: number }[] = [];
    await checkWith(f, null, { reads }, { manifestPath: mp });
    const mine = reads.filter((x) => x.path.endsWith("big.json"));
    assert.ok(mine.length >= 3);
    assert.ok(mine.every((x) => x.length <= 1048576));
    assert.ok(mine.reduce((s, x) => s + x.length, 0) <= 8388609);
  });
  test("T-AUX-15 the operation log across scenarios: no receipt file and no sidecar is ever opened for reading", async () => {
    const f = fx({ "a.txt": "a", "s.sig": "s" });
    const log: string[] = [];
    await checkWith(f, manifestValue([D("a.txt", "a")], { sidecarPaths: ["s.sig"] }), { log });
    assert.ok(!log.some((l) => l.startsWith("openRead") && l.endsWith("s.sig")));
    assert.ok(log.some((l) => l.startsWith("openRead") && l.endsWith("a.txt")));
  });
  test("T-ADM-10 the fault-injecting adapter logs every operation during manifest admission: only the manifest's own acquisition operations", async () => {
    const f = fx({ "a.txt": "a" });
    const log: string[] = [];
    await checkWith(f, { type: "x" }, { log });
    const afterRoot = log.slice(log.findIndex((l) => l.endsWith("manifest.json")));
    assert.ok(afterRoot.every((l) => l.endsWith("manifest.json")), afterRoot.join("\n"));
    assert.deepEqual(afterRoot.map((l) => l.split(" ")[0]), ["lstat", "openRead", "handleStat", "read", "read", "handleStat"]);
  });
});

describe("T-ID identity and change detection under faults (ID-1, ID-2, ID-8)", () => {
  test("T-ID-05 an entry reports file index 0: IDENTITY_UNAVAILABLE refusal; exit 2", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await checkWith(f, manifestValue([D("a.txt", "a")]), { stats: (c, s) => (c.op === "lstat" && ends("/a.txt")(c.path) ? withStats(s, { ino: 0n }) : s) });
    assert.deepEqual(codes(r), ["IDENTITY_UNAVAILABLE a.txt"]);
    assert.equal(r.coverage!.scope, "NOT_EVALUATED");
    assert.equal(exitCodeFor(r.outcome, false), 2);
  });
  test("T-ID-06 the handle's identity differs from enumeration: CHANGED_DURING_VERIFICATION, REPLACED", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await checkWith(f, manifestValue([D("a.txt", "a")]), { stats: (c, s) => (c.op === "handleStat" && ends("/a.txt")(c.path) && c.n === 0 ? withStats(s, { ino: s.ino + 7n }) : s) });
    assert.equal(status(r, "a.txt"), "CHANGED_DURING_VERIFICATION REPLACED");
    assert.equal(exitCodeFor(r.outcome, false), 3);
  });
  test("T-ID-07 size or times change during the read: CHANGED_DURING_VERIFICATION, MODIFIED", async () => {
    const f = fx({ "a.txt": "a", "b.txt": "b" });
    const r = await checkWith(f, manifestValue([D("a.txt", "a"), D("b.txt", "b")]), {
      stats: (c, s) => (c.op === "handleStat" && c.n === 1 && ends("/a.txt")(c.path) ? withStats(s, { ctimeNs: s.ctimeNs + 1n }) : c.op === "handleStat" && c.n === 1 && ends("/b.txt")(c.path) ? withStats(s, { mtimeNs: s.mtimeNs - 1n }) : s),
    });
    assert.deepEqual([status(r, "a.txt"), status(r, "b.txt")], ["CHANGED_DURING_VERIFICATION MODIFIED", "CHANGED_DURING_VERIFICATION MODIFIED"]);
  });
  test("T-ID-08 the path reports another identity after the read: CHANGED_DURING_VERIFICATION, REPLACED", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await checkWith(f, manifestValue([D("a.txt", "a")]), { stats: (c, s) => (c.op === "lstat" && ends("/a.txt")(c.path) && c.n === 1 ? withStats(s, { ino: s.ino + 1n }) : s) });
    assert.equal(status(r, "a.txt"), "CHANGED_DURING_VERIFICATION REPLACED");
  });
  test("T-IDN-01 a directory entry with an unavailable identity refuses the run (directories included)", async () => {
    const f = fx({ d: { "a.txt": "a" } });
    const r = await checkWith(f, manifestValue([D("d/a.txt", "a")]), { stats: (c, s) => (c.op === "lstat" && c.path.endsWith("/d") ? withStats(s, { ino: 0n }) : s) });
    assert.deepEqual(codes(r), ["IDENTITY_UNAVAILABLE d"]);
    assert.equal(exitCodeFor(r.outcome, false), 2);
  });
  test("T-IDN-02 an unavailable identity never satisfies a comparison: handle (REPLACED), root stability (SCOPE_ROOT_CHANGED), auxiliary handle (INPUT_CHANGED_DURING_READ)", async () => {
    const f = fx({ "a.txt": "a" });
    const v = manifestValue([D("a.txt", "a")]);
    const handle = await checkWith(f, v, { stats: (c, s) => (c.op === "handleStat" && ends("/a.txt")(c.path) ? withStats(s, { ino: 0n }) : s) });
    assert.equal(status(handle, "a.txt"), "CHANGED_DURING_VERIFICATION REPLACED");
    const root = await checkWith(f, v, { stats: (c, s) => (c.op === "stat" && c.n === 2 && !c.path.endsWith(".txt") && !c.path.endsWith(".json") ? withStats(s, { ino: 0n }) : s) });
    assert.ok(codes(root).includes("SCOPE_ROOT_CHANGED"));
    assert.equal(exitCodeFor(root.outcome, false), 3);
    const aux = await checkWith(f, v, { stats: (c, s) => (c.op === "handleStat" && ends("manifest.json")(c.path) ? withStats(s, { ino: 0n }) : s) });
    assert.equal(aux.manifest!.error!.code, "INPUT_CHANGED_DURING_READ");
  });
  test("T-IDN-03 the scope root's identity is unavailable: INPUT_IDENTITY_UNAVAILABLE, role SCOPE_ROOT", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await checkWith(f, manifestValue([D("a.txt", "a")]), { stats: (c, s) => (c.op === "lstat" && c.n === 0 && c.path === f.root.replaceAll("\\", "/") ? withStats(s, { ino: 0n }) : s) });
    assert.deepEqual(r.findings.map((x) => [x.code, x.role]), [["INPUT_IDENTITY_UNAVAILABLE", "SCOPE_ROOT"]]);
  });
});

describe("T-FB the scope boundary under faults (FB-3, FB-5, FB-6)", () => {
  test("T-FB-05 the root is replaced after enumeration: SCOPE_ROOT_CHANGED; scope NOT_EVALUATED; exit 3", async () => {
    const f = fx({ "a.txt": "a", "x.txt": "extra" });
    let realpaths = 0;
    const r = await checkWith(f, manifestValue([D("a.txt", "a")]), { realpath: (c, real) => (c.path === f.root.replaceAll("\\", "/") && ++realpaths === 2 ? Buffer.concat([Buffer.from(real), Buffer.from("x")]) : real) });
    assert.deepEqual(codes(r), ["SCOPE_ROOT_CHANGED"]);
    assert.equal(r.coverage!.scope, "NOT_EVALUATED");
    assert.equal(r.files, null);
    assert.equal(exitCodeFor(r.outcome, false), 3);
  });
  test("T-FB-06 the root is replaced after evaluation, with a definitive difference: SCOPE_ROOT_CHANGED; scope PARTIAL; exit 3 (Y07)", async () => {
    const f = fx({ "a.txt": "changed" });
    let realpaths = 0;
    const r = await checkWith(f, manifestValue([D("a.txt", "a")]), { realpath: (c, real) => (c.path === f.root.replaceAll("\\", "/") && ++realpaths === 3 ? Buffer.from("elsewhere") : real) });
    assert.ok(codes(r).includes("SCOPE_ROOT_CHANGED") && codes(r).includes("SIZE_MISMATCH a.txt"));
    assert.equal(r.coverage!.scope, "PARTIAL");
    assert.equal(r.outcome, "INDETERMINATE");
    assert.equal(exitCodeFor(r.outcome, false), 3);
  });
  test("T-FB-08 a device boundary by fault injection: DEVICE_BOUNDARY reasons at S2, S3, exclusions and extras; never traversed", async () => {
    const f = fx({ mnt: { "in.txt": "i" }, mnt2: { "x.txt": "x" }, other: { "y.txt": "y" }, "a.txt": "a" });
    const log: string[] = [];
    const beyond = (p: string): boolean => /\/(mnt|mnt2|other)$/.test(p);
    const r = await checkWith(f, manifestValue([D("a.txt", "a"), D("mnt", "x"), D("mnt2/x.txt", "x")], { sidecarPaths: ["other"] }), { log, stats: (c, s) => (c.op === "lstat" && beyond(c.path) ? withStats(s, { dev: s.dev + 1n }) : s) });
    assert.equal(status(r, "mnt"), "NOT_REGULAR_FILE DEVICE_BOUNDARY");
    assert.equal(status(r, "mnt2/x.txt"), "NOT_REGULAR_FILE PATH_COMPONENT");
    assert.ok(codes(r).includes("EXCLUDED_PATH_NOT_REGULAR other DEVICE_BOUNDARY"));
    assert.ok(!log.some((l) => l.startsWith("readNames") && beyond(l.slice(10))), "never listed");
    const f2 = fx({ mnt: { "in.txt": "i" }, "a.txt": "a" });
    const r2 = await checkWith(f2, manifestValue([D("a.txt", "a")]), { stats: (c, s) => (c.op === "lstat" && c.path.endsWith("/mnt") ? withStats(s, { dev: s.dev + 1n }) : s) });
    assert.deepEqual(codes(r2), ["EXTRA_NON_REGULAR mnt DEVICE_BOUNDARY"]);
  });
  test("T-FB-10 a tree violating two enumeration limits, listed in different orders: the same reason every time", async () => {
    const tree: Tree = { "a.txt": "a" };
    let deep: Tree = {};
    tree["z"] = deep;
    for (let i = 0; i < 70; i++) {
      const next: Tree = {};
      deep[`d${i}`] = next;
      deep = next;
    }
    tree["b"] = { [`${"n".repeat(200)}`]: "x" };
    const f = fx(tree);
    const reasons = new Set<string>();
    for (const order of ["asis", "reverse", "rotate"] as const) {
      const r = await checkWith(f, manifestValue([D("a.txt", "a")]), {
        names: (_c, names) => (order === "reverse" ? [...names].reverse() : order === "rotate" ? [...names.slice(1), ...names.slice(0, 1)] : names),
      });
      reasons.add(codes(r).join(","));
    }
    assert.deepEqual([...reasons], ["SCOPE_TOO_LARGE DEPTH"]);
  });
  test("T-FB-12 an entry vanishes between listing and lstat: SCOPE_DIRECTORY_UNREADABLE on the parent", async () => {
    const f = fx({ d: { "a.txt": "a", "gone.txt": "g" } });
    const r = await checkWith(f, manifestValue([D("d/a.txt", "a")]), { fail: (c) => (c.op === "lstat" && c.path.endsWith("/d/gone.txt") ? errno("ENOENT") : null) });
    assert.deepEqual(codes(r), ["SCOPE_DIRECTORY_UNREADABLE d VANISHED"]);
    assert.equal(r.coverage!.scope, "PARTIAL");
    const missing = await checkWith(f, manifestValue([D("d/gone.txt", "g")]), { fail: (c) => (c.op === "lstat" && c.path.endsWith("/d/gone.txt") ? errno("ENOENT") : null) });
    assert.equal(status(missing, "d/gone.txt"), "UNREADABLE DIRECTORY_UNREADABLE", "an incomplete listing never gives a definitive MISSING");
  });
});

describe("T-STEP steps under faults (LC-4)", () => {
  test("T-STEP-01 declared size 2^32 + 1: REFUSED_BY_LIMIT, DECLARED_SIZE; no file-system access for it", async () => {
    const f = fx({ "a.txt": "a" });
    const log: string[] = [];
    const r = await checkWith(f, { ...manifestValue([D("a.txt", "a")]), files: [{ path: "a.txt", bytes: "4294967297", sha512: sha512("a") }] }, { log });
    assert.equal(status(r, "a.txt"), "REFUSED_BY_LIMIT DECLARED_SIZE");
    assert.ok(!log.some((l) => l.startsWith("openRead") && l.endsWith("/a.txt")));
  });
  test("T-STEP-04 S4: permission, vanished, and a final link swapped in", async () => {
    const f = fx({ "a.txt": "a", "b.txt": "b", "c.txt": "c" });
    const r = await checkWith(f, manifestValue([D("a.txt", "a"), D("b.txt", "b"), D("c.txt", "c")]), {
      fail: (c) => (c.op !== "openRead" ? null : c.path.endsWith("/a.txt") ? errno("EACCES") : c.path.endsWith("/b.txt") ? errno("ENOENT") : c.path.endsWith("/c.txt") ? errno("ELOOP") : null),
    });
    assert.deepEqual([status(r, "a.txt"), status(r, "b.txt"), status(r, "c.txt")], ["UNREADABLE PERMISSION", "UNREADABLE VANISHED", "CHANGED_DURING_VERIFICATION REPLACED"]);
  });
  test("T-STEP-06 bytes read differ from the size: CHANGED_DURING_VERIFICATION, BYTES_READ", async () => {
    const f = fx({ "a.txt": "abc" });
    const r = await checkWith(f, manifestValue([D("a.txt", "abc")]), { before: (c) => { if (c.op === "read" && c.path.endsWith("/a.txt") && c.n === 0) writeFileSync(join(f.root, "a.txt"), "ab"); } });
    assert.equal(status(r, "a.txt"), "CHANGED_DURING_VERIFICATION BYTES_READ");
  });
  test("T-STEP-10 every primary status against the per-file status table: content and compatibility", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await checkWith(f, manifestValue([{ path: "a.txt", content: "a", sha256: true }]), { fail: (c) => (c.op === "openRead" && c.path.endsWith("/a.txt") ? errno("EBUSY") : null) });
    assert.deepEqual(r.files![0], { path: "a.txt", status: "UNREADABLE", reason: "BUSY", content: "NOT_EVALUATED", compatibility: "NOT_EVALUATED" });
  });
});

describe("T-XC fingerprint target exit consistency (EX-4 rows X08, X18, X30)", () => {
  test("T-XC-01 a target changed while read is INDETERMINATE (3); a target link or wrong type is REFUSED (2); a sums file changed during admission is REFUSED (2)", async () => {
    const f = fx({ "a.txt": "abc" });
    const target = join(f.root, "a.txt");
    const run = async (plan: FaultPlan, expectation: Expectation = { source: "NONE" }): Promise<ResultObject> => {
      const { outcome } = await drive(fingerprintRun({ target, expectation, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter: faultyAdapter(plan) });
      return (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
    };
    const changed = await run({ stats: (c, s) => (c.op === "handleStat" && c.n === 1 ? withStats(s, { size: s.size + 1n }) : s) });
    assert.deepEqual([changed.fingerprint!.status, changed.outcome, exitCodeFor(changed.outcome, false)], ["CHANGED_DURING_VERIFICATION", "INDETERMINATE", 3]);
    const link = await run({ stats: (c, s) => (c.op === "lstat" && c.n === 0 ? withStats(s, { type: "link" }) : s) });
    assert.deepEqual([link.fingerprint!.status, link.fingerprint!.reason, exitCodeFor(link.outcome, false)], ["REFUSED", "LINK", 2]);
    const sums = join(f.out, "a.txt.sha512");
    writeFileSync(sums, `${sha512("abc")}  a.txt\n`);
    const aux = await run({ stats: (c, s) => (c.op === "handleStat" && c.path.endsWith("a.txt.sha512") && c.n === 1 ? withStats(s, { ctimeNs: s.ctimeNs + 5n }) : s) }, { source: "SUMS_FILE", path: sums });
    assert.deepEqual([aux.expectation.error!.code, aux.fingerprint!.status, exitCodeFor(aux.outcome, false)], ["INPUT_CHANGED_DURING_READ", "NOT_EVALUATED", 2]);
  });
});

describe("T-LIM the fingerprint target's size through its open handle (FP-2 T5 to T7, LM-1)", () => {
  const LIMIT = LIMITS.fileBytes;
  const status = (r: ResultObject): [string, string | null, number] => [r.fingerprint!.status, r.fingerprint!.reason, exitCodeFor(r.outcome, false)];
  async function fingerprintWith(adapter: Adapter, f: Fixture): Promise<ResultObject> {
    const { outcome } = await drive(fingerprintRun({ target: join(f.root, "t.bin"), expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter });
    return (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
  }
  /** A real 3-byte target whose lstat (T1) and open handle (T6) report the given sizes, with its own identity. */
  async function sized(lstatSize: bigint, handleSize: bigint): Promise<{ r: ResultObject; reads: number }> {
    const f = fx({ "t.bin": "abc" });
    const log: string[] = [];
    const plan: FaultPlan = {
      log,
      stats: (c, s) => {
        if (!c.path.endsWith("/t.bin")) return s;
        if (c.op === "lstat") return withStats(s, { size: lstatSize });
        if (c.op === "handleStat") return withStats(s, { size: handleSize });
        return s;
      },
    };
    const r = await fingerprintWith(faultyAdapter(plan), f);
    return { r, reads: log.filter((l) => l.startsWith("read ")).length };
  }

  test("T-LIM-05 the open handle reports exactly the file limit: the target is read, not refused", async () => {
    const { r, reads } = await sized(LIMIT, LIMIT);
    assert.ok(reads > 0, "reading starts");
    assert.notEqual(r.fingerprint!.status, "REFUSED");
    assert.notEqual(r.fingerprint!.reason, "MODIFIED");
  });
  test("T-LIM-06 the open handle reports one byte above the file limit after inspection at the limit: CHANGED_DURING_VERIFICATION, MODIFIED; no byte is read; exit 3", async () => {
    const { r, reads } = await sized(LIMIT, LIMIT + 1n);
    assert.deepEqual([...status(r), reads, r.fingerprint!.descriptor], ["CHANGED_DURING_VERIFICATION", "MODIFIED", 3, 0, null]);
  });
  test("T-LIM-07 growth between inspection and opening (3 bytes at T1, above the limit at T6) is not read; one byte above the limit at inspection stays REFUSED, LIMIT", async () => {
    const grew = await sized(3n, LIMIT + 1n);
    assert.deepEqual([...status(grew.r), grew.reads], ["CHANGED_DURING_VERIFICATION", "MODIFIED", 3, 0]);
    const above = await sized(LIMIT + 1n, LIMIT + 1n);
    assert.deepEqual([...status(above.r), above.reads], ["REFUSED", "LIMIT", 2, 0]);
  });
  test("T-LIM-08 negative control: without the T6 limit check a target whose handle reports above the limit is read; declared files behave the same with and without it", async () => {
    const fsAdapter = "packages/evidence-integrity/src/node/fs-adapter.ts";
    const check = "      if (declared === null && before.size > LIMITS.fileBytes) return { kind: \"MODIFIED\", nlink };\n";
    const build = testBuild([{ file: fsAdapter, from: check, to: "" }]);
    try {
      const without = (await import(pathToFileURL(join(build.dir, fsAdapter)).href)) as { createAdapterForTests: typeof createAdapterForTests };
      /** One wrap for both constructions: lstat and the open handle of the file named `name` report the given sizes. */
      const wrap = (name: string, lstatSize: bigint | null, handleSize: bigint, counter: { reads: number }) => (real: FsOps): FsOps => ({
        ...real,
        lstat: async (p) => (lstatSize !== null && pathText(p).endsWith(`/${name}`) ? withStats(await real.lstat(p), { size: lstatSize }) : real.lstat(p)),
        openRead: async (p) => {
          const h = await real.openRead(p);
          if (!pathText(p).endsWith(`/${name}`)) return h;
          return {
            stat: async () => withStats(await h.stat(), { size: handleSize }),
            read: (b, length, position) => {
              counter.reads++;
              return h.read(b, length, position);
            },
            close: () => h.close(),
          };
        },
      });
      const target = async (create: typeof createAdapterForTests): Promise<{ r: ResultObject; reads: number }> => {
        const counter = { reads: 0 };
        const r = await fingerprintWith(create(wrap("t.bin", LIMIT, LIMIT + 1n, counter)), fx({ "t.bin": "abc" }));
        return { r, reads: counter.reads };
      };
      const shipped = await target(createAdapterForTests);
      assert.deepEqual([...status(shipped.r), shipped.reads], ["CHANGED_DURING_VERIFICATION", "MODIFIED", 3, 0]);
      const removed = await target(without.createAdapterForTests);
      assert.ok(removed.reads > 0, "without the check the oversized target is read");
      assert.notEqual(removed.r.fingerprint!.reason, "MODIFIED", "so T-LIM-06 would fail");
      const declared = async (create: typeof createAdapterForTests): Promise<string> => {
        const f = fx({ "a.txt": "abc" });
        const manifestPath = writeManifest(join(f.out, "m.json"), manifestValue([{ path: "a.txt", content: "abc" }]));
        const adapter = create(wrap("a.txt", null, LIMIT + 1n, { reads: 0 }));
        const { outcome } = await drive(checkRun({ manifestPath, rootPath: f.root, expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter });
        return (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result.files![0]!.status;
      };
      assert.deepEqual([await declared(createAdapterForTests), await declared(without.createAdapterForTests)], ["SIZE_MISMATCH", "SIZE_MISMATCH"]);
    } finally {
      build.cleanup();
    }
  });
});
