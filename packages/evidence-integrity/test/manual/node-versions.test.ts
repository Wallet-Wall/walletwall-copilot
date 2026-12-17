/**
 * Manual cross-version determinism (T-DET-03): the same scenarios under two Node.js runtimes (Node 22, the oldest the
 * repository allows, and Node 24) give byte-identical results, and the conformance vectors pass under both. Run by hand
 * before review; never on every pull request. Give the two `node` executables, separated by "|":
 *
 *   WWIP_NODE_BINARIES="/path/to/node22|/path/to/node24" node --test --test-reporter=tap packages/evidence-integrity/test/manual/node-versions.test.ts
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createOwnedRun } from "../../../mcp/test/support/owned-temp.ts";
import { CLI, manifestValue, sha512, writeManifest } from "../support/harness.ts";

const binaries = (process.env["WWIP_NODE_BINARIES"] ?? "").split("|").filter((b) => b.length > 0);
const tempRun = createOwnedRun();
const base = tempRun.dir;
after(() => tempRun.dispose());

describe("manual Node.js versions", { skip: binaries.length < 2 && "set WWIP_NODE_BINARIES to two node executables" }, () => {
  test("T-DET-03 the scenario families under Node 22 and Node 24 give byte-identical results, and the vectors pass under both", () => {
    const root = join(base, "scope");
    mkdirSync(join(root, "docs", "empty"), { recursive: true });
    writeFileSync(join(root, "a.txt"), "alpha\n");
    writeFileSync(join(root, "docs", "b.txt"), "bravo\n");
    writeFileSync(join(root, "extra.bin"), "x");
    const complete = writeManifest(join(base, "complete.json"), manifestValue([{ path: "a.txt", content: "alpha\n" }, { path: "docs/b.txt", content: "bravo\n" }, { path: "extra.bin", content: "x" }]));
    const differing = writeManifest(join(base, "differing.json"), manifestValue([{ path: "a.txt", content: "alpha\n" }, { path: "docs/b.txt", content: "bravo!" }, { path: "gone", content: "g" }], { sidecarPaths: ["z.sig"] }));
    const bad = join(base, "bad.json");
    writeFileSync(bad, `{"type":"walletwall.integrity.manifest","manifestVersion":"0.1","files":[1]}`);
    const scenarios = [
      ["fingerprint", join(root, "a.txt")],
      ["fingerprint", join(root, "a.txt"), "--expect-sha512", sha512("alpha\n")],
      ["check", "--manifest", complete, "--root", root],
      ["check", "--manifest", differing, "--root", root],
      ["check", "--manifest", bad, "--root", root],
      ["vectors"],
    ];
    const outputs = binaries.map((bin) => {
      const version = spawnSync(bin, ["--version"], { encoding: "utf8" }).stdout.trim();
      return { version, results: scenarios.map((args) => spawnSync(bin, [CLI, ...args, "--json"], { encoding: "utf8" })) };
    });
    for (const o of outputs) {
      const vectors = o.results[o.results.length - 1]!;
      assert.equal(vectors.status, 0, `${o.version}: vectors ${vectors.stdout}`);
    }
    for (let i = 0; i < scenarios.length; i++) {
      const texts = outputs.map((o) => o.results[i]!.stdout);
      for (const t of texts) assert.equal(t, texts[0], `scenario ${i} differs between ${outputs.map((o) => o.version).join(" and ")}`);
    }
    console.log(`# compared ${scenarios.length} scenarios under ${outputs.map((o) => o.version).join(", ")}`);
  });
});
