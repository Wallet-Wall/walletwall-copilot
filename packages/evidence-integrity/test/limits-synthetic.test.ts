/**
 * The enumeration limits at their exact boundaries on every run (T-FB-13), with synthetic listings and stats from the
 * fault-injecting adapter instead of real files: 100,000 and 100,001 entries, depth 64 and 65, entry paths of 4,096 and
 * 4,097 bytes, and scope path bytes at and above 33,554,432. The same boundaries with real files are the manual T-FB-09.
 */

import assert from "node:assert/strict";
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import type { ResultObject } from "../src/core/objects.ts";
import { checkRun, type RunOutcome } from "../src/core/run.ts";
import { CHECKED_AT, PLATFORM, VERIFIER, drive, faultyAdapter, fakeStats, fixture, manifestValue, writeManifest, type FaultContext, type Fixture } from "./support/harness.ts";

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});

/** A scope with one real declared file, a.txt, and a synthetic tree described by `listing` (relative dir -> names). */
async function synthetic(listing: (dirRel: string) => string[] | undefined, isDir: (rel: string) => boolean): Promise<ResultObject> {
  const f = fixture({ "a.txt": "a" });
  fixtures.push(f);
  const dev = statSync(f.root, { bigint: true }).dev;
  // The adapter addresses entries from the root's native real path (long names, canonical case); compare against the same.
  const root = realpathSync.native(f.root).replaceAll("\\", "/");
  const relOf = (c: FaultContext): string | null => {
    const p = c.path.replace(/^\/\/\?\//, "");
    if (p === root) return "";
    return p.startsWith(`${root}/`) ? p.slice(root.length + 1) : null;
  };
  let ino = 1000n;
  const inos = new Map<string, bigint>();
  const plan = {
    fakeNames: (c: FaultContext): Uint8Array[] | undefined => {
      const r = relOf(c);
      if (r === null) return undefined;
      const names = listing(r);
      return names === undefined ? undefined : names.map((n) => Buffer.from(n));
    },
    fakeLstat: (c: FaultContext) => {
      const r = relOf(c);
      if (r === null || r === "" || r === "a.txt") return undefined;
      if (!inos.has(r)) inos.set(r, ++ino);
      return fakeStats(isDir(r) ? "dir" : "file", inos.get(r)!, dev);
    },
  };
  const { outcome } = await drive(checkRun({ manifestPath: writeManifest(join(f.out, "m.json"), manifestValue([{ path: "a.txt", content: "a" }])), rootPath: f.root, expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }), { adapter: faultyAdapter(plan) });
  return (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
}
const refusal = (r: ResultObject): string => r.findings.filter((x) => x.code === "SCOPE_TOO_LARGE").map((x) => x.reason).join(",");

describe("T-FB-13 enumeration limits at their exact boundaries (FB-6, LM-1, LM-4)", () => {
  test("T-FB-13 100,000 entries are enumerated; 100,001 refuse the run with ENTRIES", async () => {
    const names = (n: number): string[] => ["a.txt", ...Array.from({ length: n - 1 }, (_, i) => `s${i.toString().padStart(6, "0")}`)];
    const at = await synthetic((d) => (d === "" ? names(100000) : undefined), () => false);
    assert.equal(refusal(at), "");
    assert.equal(at.coverage!.counts!["extraFiles"], "99999");
    const over = await synthetic((d) => (d === "" ? names(100001) : undefined), () => false);
    assert.equal(refusal(over), "ENTRIES");
  });
  test("T-FB-13 depth 64 is enumerated; an entry at depth 65 refuses the run with DEPTH", async () => {
    const chain = (levels: number) => (d: string): string[] | undefined => {
      if (d === "") return ["a.txt", "d"];
      const depth = d.split("/").length;
      return d.split("/").every((s) => s === "d") ? (depth < levels ? ["d"] : []) : undefined;
    };
    const isDir = (r: string): boolean => r.split("/").every((s) => s === "d");
    assert.equal(refusal(await synthetic(chain(64), isDir)), "");
    assert.equal(refusal(await synthetic(chain(65), isDir)), "DEPTH");
  });
  test("T-FB-13 an entry path of 4,096 bytes is enumerated; 4,097 refuses the run with ENTRY_PATH_LENGTH", async () => {
    const dir = "x".repeat(2000);
    const tree = (last: number) => (d: string): string[] | undefined => (d === "" ? ["a.txt", dir] : d === dir ? ["y".repeat(last)] : undefined);
    const isDir = (r: string): boolean => r === dir;
    assert.equal(refusal(await synthetic(tree(4096 - 2001), isDir)), "");
    assert.equal(refusal(await synthetic(tree(4097 - 2001), isDir)), "ENTRY_PATH_LENGTH");
  });
  test("T-FB-13 scope path bytes of exactly 33,554,432 are enumerated; one byte more refuses the run with SCOPE_PATH_BYTES", async () => {
    const names = (lastLength: number): string[] => ["a.txt", ...Array.from({ length: 8191 }, (_, i) => `n${i.toString().padStart(5, "0")}`.padEnd(4096, "z")), "y".repeat(lastLength)];
    assert.equal(refusal(await synthetic((d) => (d === "" ? names(4091) : undefined), () => false)), "");
    assert.equal(refusal(await synthetic((d) => (d === "" ? names(4092) : undefined), () => false)), "SCOPE_PATH_BYTES");
  });
});
