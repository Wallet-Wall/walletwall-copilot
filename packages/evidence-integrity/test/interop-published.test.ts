/**
 * Published evidence packages (T-XP). conformance/wwip-interop/published holds a pin list for the evidence packages
 * Wallet-Wall/walletwall-quantum-lab published at one revision, and a byte-exact copy of the smallest of them. That
 * package was written by another repository's producers, not by this implementation, so these tests check real
 * cross-repository agreement: admission, the manifest identity against the pinned value, file commitments, scope
 * completeness, version binding, receipts, the independent Python confirmer and byte-identical results on every
 * platform. The other pinned packages are checked by hand from an acquired checkout (test/manual/published-packages).
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { canonicalize } from "../../mcp/src/canonical.ts";
import type { ResultObject } from "../src/core/objects.ts";
import { admitPinList, type PinsReport } from "../src/core/pins.ts";
import { parseJsonText } from "../src/core/text.ts";
import { TAGS } from "../src/core/vocabulary.ts";
import { l1Digest } from "../src/node/identity.ts";
import { assertCountInvariants } from "./support/assertions.ts";
import { ROOT, fixture, runCli, runJson, sha512, type Fixture, type Tree } from "./support/harness.ts";
import { validateReceipt, validateResult } from "./support/schema.ts";

const PUBLISHED = join(ROOT, "conformance", "wwip-interop", "published");
const PINS = join(PUBLISHED, "quantum-lab.pins");
const BASE = join(PUBLISHED, "quantum-lab");
const NAME = "ql-foundation-01-r1";
const PACKAGE = join(BASE, "evidence", NAME);
const PINS_CLI = join(ROOT, "scripts", "evidence-pins.ts");
const CONFIRMER = join(ROOT, "conformance", "wwip-python", "confirm.py");

/** The revision of Wallet-Wall/walletwall-quantum-lab the pin list and the copy were taken from. A git object id locates the revision; it is not a WWIP commitment. */
const SOURCE_REVISION = "770949c6e25c2aa0c8846a65579100ae02838d64";
/** The manifest identity the source repository's own research records give for this package at that revision. */
const IDENTITY = "55d52fe2d582443f650768e5ffb26991aee95cf1e123ce2eb41adcf7c5f3fc169221d96673d9cbb5e39cb15b56165c1c69eada57cae69517baa04e5c37912a1b";
/** L0 fingerprint of the pin list file. */
const PINS_SHA512 = "34a6ccc06be2d019d88de1702e6de82e981bfeec9b0dbdbe21fcd38a8ea9c9a41722d8664af573e14bf9712b817ef03b4ccbf1869cd392b144412cf0206d8bb0";
/** L0 fingerprint of the `check --expect-manifest --json` output for the package: the same bytes on every platform. */
const RESULT_SHA512 = "e0b971794aa1b6cba2dc7189078c387cd3d5b5a4976c89aa072a675e80b39c556db236e9fb2d3c6112ebc2c512a0d93159bc90aa328dd801511a3584ccbe76da";
/** Identity of the receipt of that run with --receipt-files and no time: the same on every platform. */
const RECEIPT_IDENTITY = "02c9bce444473913848f00cdca71b55fbb12e7fd965aa4eb12a11324866613db0cf9be49dce4a6be6fbc4a076bc192e8d9ae1926c5711d4d505e837fa3c82ebe";

const TAG = "walletwall.integrity/0.1/manifest";
const SELF = "MANIFEST.wwip.json";
const IDENTITY_FILE = "MANIFEST.wwip.identity.txt";
const SUMS = "SHA512SUMS";
const DATA = ["ql02/ql02-surface-code-ecdlp-256.v0.2.json", "verification/determinism.json", "verification/exact-budget-check.json", "verification/regeneration.json", "verification/test-runs.json"];

interface Entry {
  readonly path: string;
  readonly bytes: string;
  readonly sha512: string;
}
interface Manifest {
  files: Entry[];
  manifestVersion: string;
  selfPath: string;
  sidecarPaths: string[];
  subject: { id: string; kind: string };
  type: string;
}

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});

/** The package as a declarative tree, without the file at the relative path `omit` when one is given. */
function tree(dir: string, omit: string | null = null, prefix = ""): Tree {
  const t: Tree = {};
  for (const name of readdirSync(dir)) {
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    if (rel === omit) continue;
    const p = join(dir, name);
    t[name] = statSync(p).isDirectory() ? tree(p, omit, rel) : readFileSync(p);
  }
  return t;
}
/** A copy of the package in an owned temporary scope (optionally with one file left out). */
function copy(omit: string | null = null): Fixture {
  const f = fixture(tree(PACKAGE, omit));
  fixtures.push(f);
  return f;
}
function files(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix)).flatMap((name) => {
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    return statSync(join(dir, rel)).isDirectory() ? files(dir, rel) : [rel];
  });
}
function check(root: string, extra: readonly string[]): { code: number | null; r: ResultObject; stdout: string } {
  const run = runJson(["check", "--manifest", join(root, SELF), "--root", root, ...extra]);
  assert.ok(run.json !== null, run.stderr);
  validateResult(run.json);
  const r = run.json as unknown as ResultObject;
  assertCountInvariants(r);
  return { code: run.code, r, stdout: run.stdout };
}
const codes = (r: ResultObject): string[] => r.findings.map((x) => `${x.code}${x.path === null ? "" : ` ${x.path}`}`);
const readManifest = (root: string): Manifest => JSON.parse(readFileSync(join(root, SELF), "utf8")) as Manifest;
const writeCanonical = (root: string, m: Manifest): void => writeFileSync(join(root, SELF), `${canonicalize(m)}\n`);
function python(): string | null {
  for (const cmd of ["python3", "python"]) {
    const r = spawnSync(cmd, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim() === "3") return cmd;
  }
  return null;
}

describe("T-XP published evidence packages (conformance/wwip-interop/published)", () => {
  test("T-XP-01 a package another repository published passes check against the pinned identity; without an expected identity the same run is only internally consistent, and says so", () => {
    const pinned = check(PACKAGE, ["--expect-manifest", IDENTITY]);
    assert.equal(pinned.code, 0);
    assert.equal(pinned.r.outcome, "SUCCESS");
    assert.deepEqual(pinned.r.manifest!.identity, { canonicalization: "RFC8785", digest: IDENTITY, digestAlgorithm: "SHA-512", domain: TAG });
    assert.deepEqual(pinned.r.expectation, { comparison: "MATCH", error: null, source: "ARGUMENT" });
    assert.deepEqual([pinned.r.coverage!.scope, pinned.r.coverage!.complete, pinned.r.coverage!.counts!["declared"], pinned.r.coverage!.counts!["matched"]], ["FULL", true, "5", "5"]);
    assert.deepEqual(pinned.r.coverage!.exclusions, { absent: "0", contentDiffers: "0", declared: "3", notChecked: "0", notRegular: "0", present: "3", unreadable: "0" });
    assert.deepEqual(codes(pinned.r), [`EXCLUDED_SIDECAR ${IDENTITY_FILE}`, `EXCLUDED_SELF ${SELF}`, `EXCLUDED_SIDECAR ${SUMS}`]);
    assert.deepEqual(pinned.r.files!.map((x) => `${x.path} ${x.status}`), DATA.map((p) => `${p} MATCHED`));
    assert.equal(pinned.r.assurance.case, "CM_COMPLETE_EXPECTED");
    assert.ok(pinned.r.assurance.establishes.includes("E_MANIFEST_MATCHES_EXPECTED"));
    for (const n of ["N_AUTHENTICITY", "N_PROVENANCE", "N_FRESHNESS", "N_FACTUAL_VALIDITY", "N_EXPECTATION_SOURCE"] as const) assert.ok(pinned.r.assurance.doesNotEstablish.includes(n), n);
    assert.equal(pinned.r.authenticity, "NOT_ESTABLISHED");

    const unanchored = check(PACKAGE, []);
    assert.equal(unanchored.code, 0);
    assert.equal(unanchored.r.assurance.case, "CM_COMPLETE_UNANCHORED");
    assert.deepEqual(unanchored.r.expectation, { comparison: "NOT_COMPARED", error: null, source: "NONE" });
    assert.ok(!unanchored.r.assurance.establishes.includes("E_MANIFEST_MATCHES_EXPECTED"));
    assert.ok(unanchored.r.assurance.doesNotEstablish.includes("N_MANIFEST_ANCHOR"));
    assert.ok(unanchored.r.limitations.includes("NO_EXTERNAL_COMMITMENT"));
  });

  test("T-XP-02 agreement without this implementation's producer: the published manifest is already canonical, its identity recomputed from the stored bytes is the pinned one, SHA512SUMS repeats its entries, and the Python confirmer admits it with the same identity", () => {
    const text = readFileSync(join(PACKAGE, SELF), "utf8");
    const manifest = JSON.parse(text) as Manifest;
    assert.equal(text, `${canonicalize(manifest)}\n`, "the other repository's JCS text is this repository's JCS-WW text, plus one LF");
    const stored = Buffer.concat([Buffer.from(TAG, "ascii"), Buffer.from([0]), Buffer.from(text.slice(0, -1), "utf8")]);
    assert.equal(sha512(stored), IDENTITY);
    assert.equal(readFileSync(join(PACKAGE, IDENTITY_FILE), "utf8"), `${IDENTITY}  ${SELF}\n`);
    assert.deepEqual([manifest.type, manifest.manifestVersion, manifest.subject.kind, manifest.selfPath], ["walletwall.integrity.manifest", "0.1", "EVIDENCE_PACKAGE", SELF]);
    assert.deepEqual(manifest.sidecarPaths, [IDENTITY_FILE, SUMS]);
    assert.deepEqual(manifest.files.map((e) => e.path), DATA);
    assert.equal(readFileSync(join(PACKAGE, SUMS), "utf8"), manifest.files.map((e) => `${e.sha512}  ${e.path}\n`).join(""));
    for (const e of manifest.files) {
      const bytes = readFileSync(join(PACKAGE, ...e.path.split("/")));
      assert.equal(sha512(bytes), e.sha512, e.path);
      assert.equal(String(bytes.length), e.bytes, e.path);
    }
    assert.deepEqual(files(PACKAGE).sort(), [...DATA, IDENTITY_FILE, SELF, SUMS].sort());
    for (const rel of files(PACKAGE)) assert.ok(!readFileSync(join(PACKAGE, ...rel.split("/"))).includes(13), `${rel}: no carriage return was introduced by the checkout`);

    // The independent Python confirmer, given the manifest as a MANIFEST vector whose expectation is the pin.
    const py = python();
    assert.ok(py !== null, "Python 3 is available on the CI runners");
    const f = fixture({});
    fixtures.push(f);
    const vectorFile = (identity: string): string => {
      const vectors = { type: "walletwall.integrity.conformance-vectors", vectorsVersion: "0.1", profileVersion: "0.1", vectors: [{ id: "published-ql-foundation-01-r1", kind: "MANIFEST", input: { hex: Buffer.from(text, "utf8").toString("hex") }, expected: { admission: "ADMITTED", canonical: Buffer.from(text.slice(0, -1), "utf8").toString("hex"), identity } }] };
      const p = join(f.out, `vectors-${identity.slice(0, 8)}.json`);
      writeFileSync(p, `${canonicalize(vectors)}\n`);
      return p;
    };
    const agreed = spawnSync(py, ["-I", CONFIRMER, vectorFile(IDENTITY)], { encoding: "utf8" });
    assert.equal(agreed.status, 0, agreed.stdout + agreed.stderr);
    assert.match(agreed.stdout, /confirmer: total 1 passed 1 failed 0/);
    const wrong = spawnSync(py, ["-I", CONFIRMER, vectorFile(`${"0".repeat(8)}${IDENTITY.slice(8)}`)], { encoding: "utf8" });
    assert.equal(wrong.status, 1, "positive control: another expected identity fails the confirmer");
    assert.match(wrong.stdout, /FAIL published-ql-foundation-01-r1:/);
  });

  test("T-XP-03 the result and the receipt for the published package are the same bytes on every platform, and the receipt passes consumer validation", () => {
    const { code, stdout } = check(PACKAGE, ["--expect-manifest", IDENTITY]);
    assert.equal(code, 0);
    assert.equal(sha512(stdout), RESULT_SHA512, "the canonical result differs from the pinned bytes: a platform difference, or a changed verifier, vocabulary or limit");
    assert.equal(check(PACKAGE, ["--expect-manifest", IDENTITY]).stdout, stdout, "two runs, one text");

    const f = fixture({});
    fixtures.push(f);
    const receiptPath = join(f.out, "receipt.json");
    const run = check(PACKAGE, ["--expect-manifest", IDENTITY, "--receipt", receiptPath, "--receipt-files"]);
    assert.equal(run.code, 0);
    assert.deepEqual(run.r.receipt, { identity: { canonicalization: "RFC8785", digest: RECEIPT_IDENTITY, digestAlgorithm: "SHA-512", domain: "walletwall.integrity/0.1/verification-receipt" }, status: "WRITTEN" });
    const bytes = readFileSync(receiptPath);
    const parsed = parseJsonText(bytes.toString("utf8"), 16);
    assert.ok(parsed.ok);
    validateReceipt(parsed.value);
    const receiptObject = l1Digest(TAGS.receipt, parsed.value);
    assert.ok(bytes.equals(Buffer.from(`${receiptObject.canonical}\n`, "utf8")), "the receipt is its JCS-WW text and one LF");
    assert.equal(receiptObject.digest, RECEIPT_IDENTITY);
    const receipt = JSON.parse(bytes.toString("utf8")) as { subject: { identity: { digest: string } }; expectation: object; files: { path: string; status: string }[]; checkedAt: string };
    assert.equal(receipt.subject.identity.digest, IDENTITY);
    assert.deepEqual(receipt.expectation, { comparison: "MATCH", source: "ARGUMENT" });
    assert.deepEqual(receipt.files.map((x) => `${x.path} ${x.status}`), DATA.map((p) => `${p} MATCHED`));
    assert.equal(receipt.checkedAt, "OMITTED");
    // A receipt inside the package is a usage error, and the package is left as it was.
    const inside = runCli(["check", "--manifest", join(PACKAGE, SELF), "--root", PACKAGE, "--receipt", join(PACKAGE, "receipt.json")]);
    assert.equal(inside.code, 64);
    assert.deepEqual(files(PACKAGE).sort(), [...DATA, IDENTITY_FILE, SELF, SUMS].sort());
  });

  test("T-XP-04 negative controls on copies of the published package: a changed, shortened, missing or undeclared file, an edited manifest and another manifest version each fail in their own way", () => {
    const changed = copy();
    const target = join(changed.root, "verification", "test-runs.json");
    const bytes = readFileSync(target);
    bytes[0] = bytes[0]! ^ 0x01;
    writeFileSync(target, bytes);
    let run = check(changed.root, ["--expect-manifest", IDENTITY]);
    assert.deepEqual([run.code, run.r.outcome, run.r.expectation.comparison], [1, "NEGATIVE", "MATCH"]);
    assert.ok(codes(run.r).includes("CONTENT_MISMATCH verification/test-runs.json"), codes(run.r).join());
    assert.equal(run.r.assurance.case, "CM_DISCREPANCY");

    const shortened = copy();
    const short = join(shortened.root, "verification", "determinism.json");
    writeFileSync(short, readFileSync(short).subarray(0, -1));
    run = check(shortened.root, ["--expect-manifest", IDENTITY]);
    assert.equal(run.code, 1);
    assert.ok(codes(run.r).includes("SIZE_MISMATCH verification/determinism.json"), codes(run.r).join());

    const missing = copy("verification/regeneration.json");
    assert.ok(!files(missing.root).includes("verification/regeneration.json") && files(missing.root).length === 7, "the copy lacks exactly that file");
    run = check(missing.root, ["--expect-manifest", IDENTITY]);
    assert.equal(run.code, 1);
    assert.ok(codes(run.r).includes("MISSING verification/regeneration.json"), codes(run.r).join());
    assert.equal(run.r.coverage!.complete, false);

    const extra = copy();
    writeFileSync(join(extra.root, "verification", "notes.txt"), "undeclared\n");
    run = check(extra.root, ["--expect-manifest", IDENTITY]);
    assert.equal(run.code, 1);
    assert.ok(codes(run.r).includes("EXTRA_FILE verification/notes.txt"), codes(run.r).join());

    const edited = copy();
    const m = readManifest(edited.root);
    m.subject.id = "quantum-lab-foundation-01-r1-edited";
    writeCanonical(edited.root, m);
    run = check(edited.root, ["--expect-manifest", IDENTITY]);
    assert.deepEqual([run.code, run.r.expectation.comparison, run.r.coverage!.scope, run.r.assurance.case], [1, "MISMATCH", "NOT_EVALUATED", "CM_MANIFEST_MISMATCH"]);
    assert.ok(codes(run.r).includes("EXPECTATION_MISMATCH"), codes(run.r).join());

    // Version binding: the same package relabelled as another manifest version is refused, never read as 0.1.
    for (const expectation of [["--expect-manifest", IDENTITY], []]) {
      const relabelled = copy();
      const v = readManifest(relabelled.root);
      v.manifestVersion = "0.2";
      writeCanonical(relabelled.root, v);
      run = check(relabelled.root, expectation);
      assert.deepEqual([run.code, run.r.outcome, run.r.manifest!.admission, run.r.coverage!.scope], [2, "REFUSED", "REFUSED", "NOT_EVALUATED"]);
      assert.ok(codes(run.r).some((c) => c.startsWith("UNSUPPORTED_VERSION")), codes(run.r).join());
      assert.equal(run.r.manifest!.identity, null, "a refused manifest has no identity");
    }
    assert.equal(check(copy().root, ["--expect-manifest", IDENTITY]).code, 0, "control: an untouched copy passes");
  });

  test("T-XP-05 the trust boundary on a real package: after a file, the manifest and the package's own identity file are all rewritten to agree, only an identity held outside the package still fails", () => {
    const f = copy();
    const target = join(f.root, "verification", "test-runs.json");
    const forged = Buffer.concat([readFileSync(target), Buffer.from("\n")]);
    writeFileSync(target, forged);
    const m = readManifest(f.root);
    const entry = m.files.find((e) => e.path === "verification/test-runs.json")!;
    m.files[m.files.indexOf(entry)] = { path: entry.path, bytes: String(forged.length), sha512: sha512(forged) };
    writeCanonical(f.root, m);
    const rebuilt = l1Digest(TAGS.manifest, m).digest;
    assert.notEqual(rebuilt, IDENTITY);
    writeFileSync(join(f.root, IDENTITY_FILE), `${rebuilt}  ${SELF}\n`);

    const alone = check(f.root, []);
    assert.deepEqual([alone.code, alone.r.assurance.case], [0, "CM_COMPLETE_UNANCHORED"], "internally consistent, and nothing more");
    const selfReferential = check(f.root, ["--expect-sums", join(f.root, IDENTITY_FILE)]);
    assert.deepEqual([selfReferential.code, selfReferential.r.expectation.comparison], [0, "MATCH"], "an expected value taken from the package agrees with the package");
    assert.ok(selfReferential.r.assurance.doesNotEstablish.includes("N_EXPECTATION_SOURCE"));
    const pinned = check(f.root, ["--expect-manifest", IDENTITY]);
    assert.deepEqual([pinned.code, pinned.r.outcome, pinned.r.expectation.comparison, pinned.r.coverage!.scope], [1, "NEGATIVE", "MISMATCH", "NOT_EVALUATED"]);
  });

  test("T-XP-06 the pin list: admitted, pinned by its own fingerprint, one line per package published at the recorded revision; over the copy only the present package is success and the set is not", () => {
    const bytes = readFileSync(PINS);
    assert.equal(sha512(bytes), PINS_SHA512, "quantum-lab.pins changed: update the recorded revision, the README table and this pin together");
    const admitted = admitPinList(bytes);
    assert.ok(admitted.ok);
    const paths = admitted.entries.map((e) => e.path);
    assert.equal(paths.length, 8);
    assert.deepEqual(admitted.entries.map((e) => e.root[1]!), admitted.entries.map((e) => e.root[1]!).sort(), "in the order of the package names");
    assert.ok(paths.every((p) => /^evidence\/[a-z0-9-]+\/MANIFEST\.wwip\.json$/.test(p)));
    assert.equal(admitted.entries.find((e) => e.path === `evidence/${NAME}/${SELF}`)!.identity, IDENTITY);
    const readme = readFileSync(join(PUBLISHED, "README.md"), "utf8");
    assert.ok(readme.includes(SOURCE_REVISION), "the README records the source revision");
    for (const e of admitted.entries) assert.ok(readme.includes(`\`${e.root[1]!}\``) && readme.includes(e.identity.slice(0, 16)), `${e.root[1]!} is in the README table`);

    const set = spawnSync(process.execPath, [PINS_CLI, "check", "--pins", PINS, "--base", BASE, "--json"], { encoding: "utf8" });
    const report = JSON.parse(set.stdout) as PinsReport;
    assert.deepEqual(report.entries.map((e) => `${e.exit} ${e.result === null ? "-" : String(e.result["outcome"])}`), ["66 NO_INPUT", "66 NO_INPUT", "66 NO_INPUT", "66 NO_INPUT", "66 NO_INPUT", "0 SUCCESS", "66 NO_INPUT", "66 NO_INPUT"]);
    assert.deepEqual([set.status, report.exit], [66, "66"], "a pinned package that is absent is never success");
    assert.equal(`${canonicalize(report.entries[5]!.result)}\n`, check(PACKAGE, ["--expect-manifest", IDENTITY]).stdout);
    assert.equal(sha512(`${canonicalize(report.entries[5]!.result)}\n`), RESULT_SHA512);

    const f = fixture({});
    fixtures.push(f);
    const one = join(f.out, "one.pins");
    writeFileSync(one, `${IDENTITY}  evidence/${NAME}/${SELF}\n`);
    const single = spawnSync(process.execPath, [PINS_CLI, "check", "--pins", one, "--base", BASE, "--json"], { encoding: "utf8" });
    assert.equal(single.status, 0, single.stderr);
    // The pin list as stored lies outside the copy it is used on; used from inside, it would be refused.
    const insideBase = spawnSync(process.execPath, [PINS_CLI, "check", "--pins", PINS, "--base", PUBLISHED, "--json"], { encoding: "utf8" });
    assert.equal((JSON.parse(insideBase.stdout) as PinsReport).pins.error!.code, "PINS_INSIDE_BASE");
  });
});
