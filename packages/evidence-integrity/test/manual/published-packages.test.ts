/**
 * Manual check of every pinned published package (T-XP-07). conformance/wwip-interop/published/quantum-lab.pins names
 * the evidence packages Wallet-Wall/walletwall-quantum-lab published at the revision recorded in that folder's README;
 * only the smallest is copied into this repository. This test checks all of them from a checkout you acquired
 * yourself. Acquisition uses the network and is a separate step (the README gives the commands); this test, like the
 * tool it runs, opens no network connection. Run by hand, never on every pull request:
 *
 *   WWIP_QUANTUM_LAB_CHECKOUT=/path/to/checkout node --test --test-reporter=tap packages/evidence-integrity/test/manual/published-packages.test.ts
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { canonicalize } from "../../../mcp/src/canonical.ts";
import { admitPinList, type PinsReport } from "../../src/core/pins.ts";
import { ROOT, runCli, sha512 } from "../support/harness.ts";

const checkout = process.env["WWIP_QUANTUM_LAB_CHECKOUT"] ?? "";
const PINS = join(ROOT, "conformance", "wwip-interop", "published", "quantum-lab.pins");
const PINS_CLI = join(ROOT, "scripts", "evidence-pins.ts");
const TAG = "walletwall.integrity/0.1/manifest";

describe("manual published packages", { skip: checkout === "" && "set WWIP_QUANTUM_LAB_CHECKOUT to a checkout of the recorded revision" }, () => {
  test("T-XP-07 every pinned package of the acquired checkout: complete against its pin, each entry the verifier's own result, the identity and file fingerprints reproduced from the stored bytes, and the README's table equal to the manifests", () => {
    const admitted = admitPinList(readFileSync(PINS));
    assert.ok(admitted.ok);
    const readme = readFileSync(join(ROOT, "conformance", "wwip-interop", "published", "README.md"), "utf8");
    const grouped = (n: bigint): string => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const run = spawnSync(process.execPath, [PINS_CLI, "check", "--pins", PINS, "--base", checkout, "--json"], { encoding: "utf8", maxBuffer: 1 << 28 });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(run.stdout) as PinsReport;
    assert.equal(report.exit, "0");
    assert.equal(report.entries.length, admitted.entries.length);
    for (const [i, pin] of admitted.entries.entries()) {
      const entry = report.entries[i]!;
      const result = entry.result as { outcome: string; assurance: { case: string }; coverage: { complete: boolean; scope: string }; manifest: { identity: { digest: string } } };
      assert.deepEqual([entry.path, entry.exit, entry.condition, result.outcome, result.assurance.case, result.coverage.scope, result.coverage.complete], [pin.path, "0", null, "SUCCESS", "CM_COMPLETE_EXPECTED", "FULL", true], pin.path);
      assert.equal(result.manifest.identity.digest, pin.identity, pin.path);
      const root = join(checkout, ...pin.root);
      const direct = runCli(["check", "--manifest", join(root, pin.manifest), "--root", root, "--expect-manifest", pin.identity, "--json"]);
      assert.equal(`${canonicalize(entry.result)}\n`, direct.stdout, pin.path);
      // Without the verifier: the stored canonical text gives the identity, and every declared file its fingerprint.
      const text = readFileSync(join(root, pin.manifest), "utf8");
      const manifest = JSON.parse(text) as { files: { path: string; bytes: string; sha512: string }[] };
      assert.equal(text, `${canonicalize(manifest)}\n`, pin.path);
      assert.equal(sha512(Buffer.concat([Buffer.from(TAG, "ascii"), Buffer.from([0]), Buffer.from(text.slice(0, -1), "utf8")])), pin.identity, pin.path);
      for (const f of manifest.files) {
        const bytes = readFileSync(join(root, ...f.path.split("/")));
        assert.deepEqual([sha512(bytes), String(bytes.length)], [f.sha512, f.bytes], `${pin.path}: ${f.path}`);
      }
      assert.equal(readFileSync(join(root, "SHA512SUMS"), "utf8"), manifest.files.map((f) => `${f.sha512}  ${f.path}\n`).join(""), pin.path);
      const declaredBytes = grouped(manifest.files.reduce((sum, f) => sum + BigInt(f.bytes), 0n));
      const row = ["", ` \`${pin.root[1]!}\` `, ` ${String(manifest.files.length)} `, ` ${declaredBytes} `, ` \`${pin.identity.slice(0, 16)}\` `].join("|");
      assert.ok(readme.includes(row), `${pin.path}: the README row ${row}`);
    }
  });
});
