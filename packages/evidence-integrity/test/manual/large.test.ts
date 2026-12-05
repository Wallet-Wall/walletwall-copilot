/**
 * Manual tests with large real inputs (run by hand on Linux before review; never on every pull request, never
 * scheduled). T-LIM-01 reads a 4 GiB sparse file through the command line; T-FB-09 creates real trees at the
 * enumeration limits. The entry-path-length boundary is exercised with synthetic listings in limits-synthetic.test.ts:
 * on Linux an absolute path to a 4,096-byte relative path exceeds PATH_MAX, so it cannot be reached with real files.
 *
 *   node --test --test-reporter=tap packages/evidence-integrity/test/manual/large.test.ts
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createOwnedRun } from "../../../mcp/test/support/owned-temp.ts";
import { CLI, WINDOWS, manifestValue, writeManifest } from "../support/harness.ts";

const tempRun = createOwnedRun();
const base = tempRun.dir;
after(() => tempRun.dispose());
const run = (args: string[]): { code: number | null; json: Record<string, unknown> } => {
  const r = spawnSync(process.execPath, [CLI, ...args, "--json"], { encoding: "utf8", maxBuffer: 1 << 30, timeout: 600000 });
  return { code: r.status, json: JSON.parse(r.stdout) as Record<string, unknown> };
};
const refusal = (j: Record<string, unknown>): string => (j["findings"] as { code: string; reason: string | null }[]).filter((f) => f.code === "SCOPE_TOO_LARGE").map((f) => f.reason).join(",");

describe("manual large inputs (Linux)", { skip: WINDOWS && "run on Linux" }, () => {
  test("T-LIM-01 a file of exactly 2^32 bytes through the command line: the digest equals head -c 4294967296 /dev/zero | sha512sum", () => {
    const big = join(base, "four-gib.bin");
    writeFileSync(big, "");
    truncateSync(big, 2 ** 32);
    const reference = execFileSync("sh", ["-c", "head -c 4294967296 /dev/zero | sha512sum"], { encoding: "utf8", maxBuffer: 1 << 20 }).slice(0, 128);
    const r = run(["fingerprint", big]);
    assert.equal(r.code, 0);
    assert.equal((r.json["fingerprint"] as { descriptor: { digest: string } }).descriptor.digest, reference);
    tempRun.remove(big);
  });
  test("T-FB-09 100,000 entries enumerated and 100,001 refused (ENTRIES); depth 64 enumerated and 65 refused (DEPTH); scope path bytes at and above the limit (SCOPE_PATH_BYTES)", () => {
    const tree = (name: string, files: number): string => {
      const root = join(base, name);
      mkdirSync(root);
      writeFileSync(join(root, "a.txt"), "a");
      for (let i = 1; i < files; i++) writeFileSync(join(root, `f${i.toString().padStart(6, "0")}`), "");
      return root;
    };
    const manifest = writeManifest(join(base, "m.json"), manifestValue([{ path: "a.txt", content: "a" }]));
    assert.equal(refusal(run(["check", "--manifest", manifest, "--root", tree("e100000", 100000)]).json), "");
    assert.equal(refusal(run(["check", "--manifest", manifest, "--root", tree("e100001", 100001)]).json), "ENTRIES");

    const chain = (name: string, levels: number): string => {
      const root = join(base, name);
      let dir = root;
      mkdirSync(root);
      writeFileSync(join(root, "a.txt"), "a");
      for (let i = 0; i < levels; i++) {
        dir = join(dir, "d");
        mkdirSync(dir);
      }
      return root;
    };
    assert.equal(refusal(run(["check", "--manifest", manifest, "--root", chain("depth64", 64)]).json), "");
    assert.equal(refusal(run(["check", "--manifest", manifest, "--root", chain("depth65", 65)]).json), "DEPTH");

    // Scope path bytes: a.txt (5) + a 250-byte directory (250) + files below it (251 + name length each) = exactly 33,554,432.
    const pathBytes = (name: string, extra: number): string => {
      const root = join(base, name);
      const dir = join(root, "p".repeat(250));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(root, "a.txt"), "a");
      // 80,000 files below the directory share the remaining bytes; each costs 251 + its name length (168 or 169 bytes).
      const total = 33554432 + extra - 5 - 250;
      const n = 80000;
      const cost = Math.floor(total / n);
      const longer = total - cost * n;
      let sum = 5 + 250;
      for (let i = 0; i < n; i++) {
        const fileName = `f${i.toString().padStart(6, "0")}`.padEnd(cost - 251 + (i < longer ? 1 : 0), "q");
        writeFileSync(join(dir, fileName), "");
        sum += 251 + fileName.length;
      }
      assert.equal(sum, 33554432 + extra);
      return root;
    };
    assert.equal(refusal(run(["check", "--manifest", manifest, "--root", pathBytes("bytes-at", 0)]).json), "");
    assert.equal(refusal(run(["check", "--manifest", manifest, "--root", pathBytes("bytes-over", 1)]).json), "SCOPE_PATH_BYTES");
  });
});
