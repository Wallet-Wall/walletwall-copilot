/**
 * Cross-repository compatibility fixture (T-XR). conformance/wwip-interop/example-package is a synthetic evidence
 * package in the layout WalletWall repositories publish: the manifest stored as its JCS-WW text plus LF, a GNU
 * SHA512SUMS sidecar and a one-line identity sidecar. These tests pin how the shipped command line treats that layout,
 * that the tool-independent checks in conformance/wwip-interop/README.md agree with it, and that this repository's
 * one-line release record works as an expectation file. The file names are a convention, not WWIP 0.1 requirements.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { canonicalize } from "../../mcp/src/canonical.ts";
import type { ResultObject } from "../src/core/objects.ts";
import { assertCountInvariants } from "./support/assertions.ts";
import { ROOT, fixture, runJson, sha512, type Fixture, type Tree } from "./support/harness.ts";
import { validateResult } from "./support/schema.ts";

const PACKAGE = join(ROOT, "conformance", "wwip-interop", "example-package");
/** Computed when the fixture was made, three ways: node:crypto, coreutils sha512sum and Python hashlib. */
const IDENTITY = "0bb9c36e27d319f46b8d4ba7b3b65c3fef3fb3d5115de2139e9234d81cf8b36db33f1ac3c500002f4307258c7a1f52a86da617eecd8803d20fab0cd759075e6c";
const TAG = "walletwall.integrity/0.1/manifest";
const SELF = "MANIFEST.wwip.json";
const IDENTITY_FILE = "MANIFEST.wwip.identity.txt";
const SUMS = "SHA512SUMS";
const DATA = ["data/readings.json", "method.txt"];

interface Entry {
  readonly path: string;
  readonly bytes: string;
  readonly sha512: string;
}

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});

/** The package as a declarative tree, to copy it into an owned temporary scope. */
function tree(dir: string): Tree {
  const t: Tree = {};
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    t[name] = statSync(p).isDirectory() ? tree(p) : readFileSync(p);
  }
  return t;
}
function copy(): Fixture {
  const f = fixture(tree(PACKAGE));
  fixtures.push(f);
  return f;
}
function files(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix)).flatMap((name) => {
    const rel = prefix === "" ? name : `${prefix}/${name}`;
    return statSync(join(dir, rel)).isDirectory() ? files(dir, rel) : [rel];
  });
}

/** Run `check` through the shipped command line on a package root; the result is validated against the schema. */
function check(root: string, expectation: readonly string[]): { code: number | null; r: ResultObject } {
  const run = runJson(["check", "--manifest", join(root, SELF), "--root", root, ...expectation]);
  assert.ok(run.json !== null, run.stderr);
  validateResult(run.json);
  const r = run.json as unknown as ResultObject;
  assertCountInvariants(r);
  return { code: run.code, r };
}
const codes = (r: ResultObject): string[] => r.findings.map((x) => `${x.code}${x.path === null ? "" : ` ${x.path}`}`);

describe("T-XR cross-repository compatibility fixture (conformance/wwip-interop)", () => {
  test("T-XR-01 the example package passes check against its recorded identity: exit 0, complete, the manifest and both sidecars excluded", () => {
    const { code, r } = check(PACKAGE, ["--expect-manifest", IDENTITY]);
    assert.equal(code, 0);
    assert.equal(r.outcome, "SUCCESS");
    assert.equal(r.manifest!.identity!.digest, IDENTITY);
    assert.equal(r.manifest!.identity!.domain, TAG);
    assert.deepEqual(r.expectation, { comparison: "MATCH", error: null, source: "ARGUMENT" });
    assert.equal(r.coverage!.scope, "FULL");
    assert.equal(r.coverage!.complete, true);
    assert.equal(r.coverage!.counts!["declared"], "2");
    assert.equal(r.coverage!.counts!["matched"], "2");
    assert.deepEqual(r.coverage!.exclusions, { absent: "0", contentDiffers: "0", declared: "3", notChecked: "0", notRegular: "0", present: "3", unreadable: "0" });
    assert.deepEqual(codes(r), [`EXCLUDED_SIDECAR ${IDENTITY_FILE}`, `EXCLUDED_SELF ${SELF}`, `EXCLUDED_SIDECAR ${SUMS}`]);
    assert.deepEqual(r.files!.map((x) => `${x.path} ${x.status}`), DATA.map((p) => `${p} MATCHED`));
    assert.equal(r.assurance.case, "CM_COMPLETE_EXPECTED");
  });

  test("T-XR-02 the identity sidecar is one sums line naming the manifest; inside the scope it is admitted as a declared sidecar, matches, and its source is not authenticated", () => {
    assert.equal(readFileSync(join(PACKAGE, IDENTITY_FILE), "utf8"), `${IDENTITY}  ${SELF}\n`);
    const { code, r } = check(PACKAGE, ["--expect-sums", join(PACKAGE, IDENTITY_FILE)]);
    assert.equal(code, 0);
    assert.equal(r.outcome, "SUCCESS");
    assert.deepEqual(r.expectation, { comparison: "MATCH", error: null, source: "SUMS_FILE" });
    assert.ok(r.limitations.includes("EXPECTATION_SOURCE_NOT_AUTHENTICATED"));
    assert.ok(r.assurance.doesNotEstablish.includes("N_EXPECTATION_SOURCE"));
  });

  test("T-XR-03 tool-independent agreement: the manifest is stored canonically, the identity recomputed from its stored bytes is the recorded one, and SHA512SUMS repeats the entries, which match the files", () => {
    const text = readFileSync(join(PACKAGE, SELF), "utf8");
    const manifest = JSON.parse(text) as { files: Entry[]; selfPath: string; sidecarPaths: string[] };
    assert.equal(text, `${canonicalize(manifest)}\n`, "stored as its JCS-WW text plus one LF");
    // The README's shortcut: SHA-512 of the tag, one zero byte and the stored text without its final LF.
    const stored = Buffer.concat([Buffer.from(TAG, "ascii"), Buffer.from([0]), Buffer.from(text.slice(0, -1), "utf8")]);
    assert.equal(sha512(stored), IDENTITY);
    assert.equal(manifest.selfPath, SELF);
    assert.deepEqual(manifest.sidecarPaths, [IDENTITY_FILE, SUMS]);
    assert.deepEqual(manifest.files.map((e) => e.path), DATA);
    assert.equal(readFileSync(join(PACKAGE, SUMS), "utf8"), manifest.files.map((e) => `${e.sha512}  ${e.path}\n`).join(""));
    for (const e of manifest.files) {
      const bytes = readFileSync(join(PACKAGE, ...e.path.split("/")));
      assert.equal(sha512(bytes), e.sha512, e.path);
      assert.equal(String(bytes.length), e.bytes, e.path);
    }
    assert.deepEqual(files(PACKAGE).sort(), [...DATA, IDENTITY_FILE, SELF, SUMS].sort());
  });

  test("T-XR-04 negative controls on copies: a changed file, an undeclared file and an edited manifest fail; an edited SHA512SUMS does not, because sidecar content is outside coverage", () => {
    const changed = copy();
    const target = join(changed.root, "method.txt");
    const bytes = readFileSync(target);
    bytes[0] = bytes[0]! ^ 0x20;
    writeFileSync(target, bytes);
    let run = check(changed.root, ["--expect-manifest", IDENTITY]);
    assert.equal(run.code, 1);
    assert.equal(run.r.outcome, "NEGATIVE");
    assert.ok(codes(run.r).includes("CONTENT_MISMATCH method.txt"), codes(run.r).join());

    const extra = copy();
    writeFileSync(join(extra.root, "notes.txt"), "undeclared\n");
    run = check(extra.root, ["--expect-manifest", IDENTITY]);
    assert.equal(run.code, 1);
    assert.ok(codes(run.r).includes("EXTRA_FILE notes.txt"), codes(run.r).join());

    const edited = copy();
    const value = JSON.parse(readFileSync(join(edited.root, SELF), "utf8")) as { subject: { id: string } };
    value.subject.id = "wwip-interop-edited";
    writeFileSync(join(edited.root, SELF), `${canonicalize(value)}\n`);
    run = check(edited.root, ["--expect-manifest", IDENTITY]);
    assert.equal(run.code, 1);
    assert.equal(run.r.expectation.comparison, "MISMATCH");
    assert.equal(run.r.coverage!.scope, "NOT_EVALUATED");
    assert.ok(codes(run.r).includes("EXPECTATION_MISMATCH"), codes(run.r).join());

    const sums = copy();
    writeFileSync(join(sums.root, SUMS), "not a sums file\n");
    run = check(sums.root, ["--expect-manifest", IDENTITY]);
    assert.equal(run.code, 0);
    assert.equal(run.r.outcome, "SUCCESS");
    assert.ok(run.r.assurance.doesNotEstablish.includes("N_SIDECAR_CONTENT"));
  });

  test("T-XR-05 the release record security/bundle.sha512 is one sums line: fingerprint of the bundle it names matches it", () => {
    const record = readFileSync(join(ROOT, "security", "bundle.sha512"), "utf8");
    assert.match(record, /^[0-9a-f]{128} {2}[\x21-\x7e]+\n$/);
    const named = record.slice(130, -1);
    const run = runJson(["fingerprint", join(ROOT, ...named.split("/")), "--expect-sums", join(ROOT, "security", "bundle.sha512")]);
    assert.equal(run.code, 0, run.stderr);
    validateResult(run.json);
    const r = run.json as unknown as ResultObject;
    assert.equal(r.outcome, "SUCCESS");
    assert.deepEqual(r.expectation, { comparison: "MATCH", error: null, source: "SUMS_FILE" });
  });
});
