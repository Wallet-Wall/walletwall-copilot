/**
 * Properties of the pure core: PathRef (T-NAME-03, T-NAME-08, T-NAME-10), exact limit arithmetic (T-LIM-02 to
 * T-LIM-04), and the count and completeness invariants over many generated scenarios (T-SCN-06, T-SCN-07).
 */

import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { finding, limitsObject, sortFindings, type ResultObject } from "../src/core/objects.ts";
import { pathRef } from "../src/core/pathref.ts";
import { relPathReason } from "../src/core/grammar.ts";
import { checkRun, fingerprintRun, type RunOutcome } from "../src/core/run.ts";
import { LIMITS } from "../src/core/vocabulary.ts";
import { CHECKED_AT, PLATFORM, VERIFIER, drive, faultyAdapter, fixture, manifestValue, sha512, withStats, writeManifest, type Fixture, type Tree } from "./support/harness.ts";
import { assertCountInvariants } from "./support/assertions.ts";

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});
const b = (s: string): Uint8Array => new TextEncoder().encode(s);

describe("T-NAME PathRef (NP-3)", () => {
  test("T-NAME-03 non-ASCII names, names with spaces, paths deeper than 16 levels or longer than 240 bytes: hexadecimal form; RelPath-valid paths reported as RelPath", () => {
    assert.equal(pathRef(b("docs/readme.md")), "docs/readme.md");
    assert.equal(pathRef(b("a b")), "~hex:612062");
    assert.equal(pathRef(b(`caf${String.fromCodePoint(0xe9)}`)), "~hex:636166c3a9");
    const deep = Array(17).fill("d").join("/");
    assert.equal(pathRef(b(deep)), `~hex:${Buffer.from(deep).toString("hex")}`);
    const long = `${"a".repeat(64)}/${"b".repeat(64)}/${"c".repeat(64)}/${"d".repeat(46)}`;
    assert.equal(long.length, 241);
    assert.equal(pathRef(b(long)), `~hex:${Buffer.from(long).toString("hex")}`);
    assert.equal(pathRef(b(long.slice(0, 240))), long.slice(0, 240));
  });
  test("T-NAME-08 property over generated names: a PathRef never equals a RelPath, and the mapping is injective", () => {
    const seen = new Map<string, string>();
    const alphabet = [0x61, 0x2e, 0x2d, 0x5f, 0x20, 0x7e, 0x2f, 0xc3, 0xa9, 0xff, 0x7f, 0x00];
    const names: Uint8Array[] = [];
    for (let len = 1; len <= 3; len++) {
      const total = alphabet.length ** len;
      for (let n = 0; n < total; n++) {
        const bytes = [];
        let k = n;
        for (let i = 0; i < len; i++) {
          bytes.push(alphabet[k % alphabet.length]!);
          k = Math.floor(k / alphabet.length);
        }
        names.push(Uint8Array.from(bytes));
      }
    }
    for (const name of names) {
      const ref = pathRef(name);
      const key = Buffer.from(name).toString("hex");
      if (ref.startsWith("~hex:")) assert.notEqual(relPathReason(ref), null, "a hex PathRef is never a RelPath");
      else assert.equal(relPathReason(ref), null);
      assert.ok(/^[\x20-\x7e]+$/.test(ref));
      const prior = seen.get(ref);
      assert.ok(prior === undefined || prior === key, `two names give ${ref}`);
      seen.set(ref, key);
    }
    assert.ok(names.length > 1800);
  });
  test("T-NAME-10 findings mixing RelPaths and PathRefs are sorted by the bytes of the path string", () => {
    const sorted = sortFindings([
      finding("EXTRA_FILE", "~hex:ff"), finding("EXTRA_FILE", "b.txt"), finding("ABORTED"), finding("EXTRA_FILE", "A.txt"),
      finding("EMPTY_DIRECTORY", "b.txt"), finding("ALIASED_PHYSICAL_FILE", "b.txt", "EXCLUDED_PATH"), finding("ALIASED_PHYSICAL_FILE", "b.txt", "DECLARED_PATH"),
    ]);
    assert.deepEqual(sorted.map((x) => `${x.path ?? "-"} ${x.code}${x.reason === null ? "" : ` ${x.reason}`}`), [
      "- ABORTED", "A.txt EXTRA_FILE", "b.txt ALIASED_PHYSICAL_FILE DECLARED_PATH", "b.txt ALIASED_PHYSICAL_FILE EXCLUDED_PATH", "b.txt EXTRA_FILE", "b.txt EMPTY_DIRECTORY", "~hex:ff EXTRA_FILE",
    ]);
  });
});

async function run(tree: Tree, manifest: unknown): Promise<ResultObject> {
  const f = fixture(tree);
  fixtures.push(f);
  const { outcome } = await drive(checkRun({ manifestPath: writeManifest(join(f.out, "m.json"), manifest), rootPath: f.root, expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }));
  return (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
}

describe("T-LIM limits (LM-1 to LM-4)", () => {
  test("T-LIM-02 a target and a declared file of 2^32 + 1 bytes: TARGET_TOO_LARGE with zero bytes read; REFUSED_BY_LIMIT without access", async () => {
    const f = fixture({ "a.txt": "a" });
    fixtures.push(f);
    const reads: { path: string; length: number }[] = [];
    const { outcome } = await drive(fingerprintRun({ target: join(f.root, "a.txt"), expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), {
      adapter: faultyAdapter({ reads, stats: (c, s) => (c.op === "lstat" ? withStats(s, { size: LIMITS.fileBytes + 1n }) : s) }),
    });
    const r = (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
    assert.deepEqual([r.fingerprint!.status, r.fingerprint!.reason, r.findings.map((x) => x.code)], ["REFUSED", "LIMIT", ["TARGET_TOO_LARGE"]]);
    assert.equal(reads.length, 0);
    const declared = await run({ "a.txt": "a" }, { ...manifestValue([{ path: "a.txt", content: "a" }]), files: [{ path: "a.txt", bytes: (LIMITS.fileBytes + 1n).toString(), sha512: sha512("a") }] });
    assert.equal(declared.files![0]!.status, "REFUSED_BY_LIMIT");
  });
  test("T-LIM-03 declared totals above 2^36 and above 2^64: TOTAL_LIMIT_EXCEEDED, computed exactly", async () => {
    const above36 = await run({ "a.txt": "a" }, { ...manifestValue([]), files: [{ path: "a", bytes: "34359738368", sha512: sha512("a") }, { path: "b", bytes: "34359738369", sha512: sha512("b") }] });
    assert.deepEqual(above36.findings.map((x) => x.code), ["TOTAL_LIMIT_EXCEEDED"]);
    const at36 = await run({ "a.txt": "a" }, { ...manifestValue([]), files: [{ path: "a", bytes: "34359738368", sha512: sha512("a") }, { path: "b", bytes: "34359738368", sha512: sha512("b") }] });
    assert.ok(!at36.findings.some((x) => x.code === "TOTAL_LIMIT_EXCEEDED"), "2^36 exactly is within the limit");
    const max = "18446744073709551615";
    const above64 = await run({ "a.txt": "a" }, { ...manifestValue([]), files: [{ path: "a", bytes: max, sha512: sha512("a") }, { path: "b", bytes: max, sha512: sha512("b") }] });
    assert.deepEqual(above64.findings.map((x) => x.code), ["TOTAL_LIMIT_EXCEEDED"], "no wrap-around above 2^64");
  });
  test("T-LIM-04 the limits member of results: the 15 names and values of LM-1", () => {
    assert.deepEqual(limitsObject(), {
      manifestTextBytes: "8388608", expectationFileBytes: "4096", nestingDepth: "3", filesMax: "10000", sidecarsMax: "8", pathBytes: "240", pathSegments: "16",
      segmentBytes: "64", fileBytes: "4294967296", totalBytes: "68719476736", scopeEntries: "100000", scopeDepth: "64", entryPathBytes: "4096", scopePathBytes: "33554432", hashChunkBytes: "1048576",
    });
  });
});

describe("T-SCN properties over generated scenarios (CT-2 to CT-5, LC-7)", () => {
  const scenarios = (): [Tree, unknown][] => {
    const out: [Tree, unknown][] = [];
    const contents = ["a", "b", "c"];
    for (let mask = 0; mask < 27; mask++) {
      const tree: Tree = {};
      const declared: { path: string; content: string }[] = [];
      contents.forEach((c, i) => {
        const mode = Math.floor(mask / 3 ** i) % 3;
        if (mode === 0) {
          tree[`${c}.txt`] = c;
          declared.push({ path: `${c}.txt`, content: c });
        } else if (mode === 1) {
          tree[`${c}.txt`] = `${c}!`;
          declared.push({ path: `${c}.txt`, content: `${c}?` });
        } else tree[`${c}.extra`] = c;
      });
      if (declared.length === 0) declared.push({ path: "z.txt", content: "z" });
      out.push([tree, manifestValue(declared.sort((x, y) => (x.path < y.path ? -1 : 1)), mask % 2 === 0 ? { sidecarPaths: ["s.sig"] } : {})]);
    }
    return out;
  };
  test("T-SCN-06 property over every scenario result: the invariants of CT-2 and CT-3 hold", async () => {
    for (const [tree, manifest] of scenarios()) assertCountInvariants(await run(tree, manifest));
  });
  test("T-SCN-07 property over every scenario result: complete is true exactly when the scope is FULL and the outcome SUCCESS", async () => {
    let completes = 0;
    for (const [tree, manifest] of scenarios()) {
      const r = await run(tree, manifest);
      assert.equal(r.coverage!.complete, r.coverage!.scope === "FULL" && r.outcome === "SUCCESS");
      if (r.coverage!.complete) {
        completes++;
        assert.equal(r.coverage!.counts!["matched"], r.coverage!.counts!["declared"]);
        assert.deepEqual([r.coverage!.counts!["aliased"], r.coverage!.counts!["extraFiles"], r.coverage!.counts!["extraNonRegular"]], ["0", "0", "0"]);
      }
    }
    assert.ok(completes >= 1);
  });
});
