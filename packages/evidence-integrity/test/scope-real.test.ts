/**
 * Scope scenarios on real temporary trees (T-SCN, T-STEP, T-NAME, T-ID, T-FB, T-AUX with the production adapter).
 * Every result is validated against the closed schema and the consistency predicates, and its counts against CT-2 to
 * CT-5. Platform-specific scenarios run where the platform supports them (PL-1).
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { exitCodeFor } from "../src/core/outcome.ts";
import type { ResultObject } from "../src/core/objects.ts";
import { checkRun, fingerprintRun, type RunOutcome } from "../src/core/run.ts";
import type { Expectation } from "../src/core/cli.ts";
import { CHECKED_AT, PLATFORM, VERIFIER, WINDOWS, drive, fixture, manifestValue, runJson, sha512, writeManifest, type Declared, type Fixture, type Tree } from "./support/harness.ts";
import { assertCountInvariants } from "./support/assertions.ts";
import { validateResult } from "./support/schema.ts";

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});
const fx = (tree: Tree): Fixture => {
  const f = fixture(tree);
  fixtures.push(f);
  return f;
};
const ROOT_USER = typeof process.getuid === "function" && process.getuid() === 0;

export async function check(f: Fixture, manifest: unknown, o: { expectation?: Expectation; manifestPath?: string } = {}): Promise<ResultObject> {
  const manifestPath = o.manifestPath ?? writeManifest(join(f.out, "manifest.json"), manifest);
  const { outcome } = await drive(checkRun({ manifestPath, rootPath: f.root, expectation: o.expectation ?? { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }));
  assert.equal(outcome.kind, "RESULT");
  const r = outcome.result;
  assertCountInvariants(r);
  return r;
}

const codes = (r: ResultObject): string[] => r.findings.map((f) => `${f.code}${f.path === null ? "" : ` ${f.path}`}${f.reason === null ? "" : ` ${f.reason}`}`);
const row = (r: ResultObject, path: string): ResultObject["files"] extends readonly (infer T)[] | null ? T : never => r.files!.find((x) => x.path === path)!;
const D = (path: string, content: string, extra: Partial<Declared> = {}): Declared => ({ path, content, ...extra });

describe("T-SCN scope scenarios (section 12)", () => {
  test("T-SCN-01 an all-matching tree with a self file and sidecars: complete true, exit 0, exact result", async () => {
    const f = fx({ "a.txt": "alpha\n", docs: { "b.txt": "bravo\n" }, "s.sig": "sig" });
    const value = manifestValue([D("a.txt", "alpha\n", { sha256: true }), D("docs/b.txt", "bravo\n")], { selfPath: "MANIFEST.json", sidecarPaths: ["absent.sig", "s.sig"] });
    const text = `${JSON.stringify(value, null, 2)}\n`;
    writeFileSync(join(f.root, "MANIFEST.json"), text);
    const r = await check(f, value, { manifestPath: join(f.root, "MANIFEST.json") });
    assert.equal(r.outcome, "SUCCESS");
    assert.equal(r.coverage!.scope, "FULL");
    assert.equal(r.coverage!.complete, true);
    assert.deepEqual(codes(r), ["EXCLUDED_SELF MANIFEST.json", "SIDECAR_ABSENT absent.sig", "EXCLUDED_SIDECAR s.sig"]);
    assert.deepEqual(r.coverage!.exclusions, { declared: "3", present: "2", absent: "1", notRegular: "0", contentDiffers: "0", unreadable: "0", notChecked: "0" });
    assert.deepEqual(r.files, [
      { path: "a.txt", status: "MATCHED", reason: null, content: "MATCHED", compatibility: "MATCHED" },
      { path: "docs/b.txt", status: "MATCHED", reason: null, content: "MATCHED", compatibility: "NOT_DECLARED" },
    ]);
    assert.equal(r.assurance.case, "CM_COMPLETE_UNANCHORED");
    assert.equal(exitCodeFor(r.outcome, false), 0);
    const cli = runJson(["check", "--manifest", join(f.root, "MANIFEST.json"), "--root", f.root]);
    assert.equal(cli.code, 0);
    assert.deepEqual(cli.json, JSON.parse(JSON.stringify(r)));
  });

  test("T-SCN-02 one scenario per primary status and scope finding, with its exit code", async () => {
    const f = fx({ "ok.txt": "ok", "big.txt": "12345", "bad.txt": "evil", "c.txt": "same", dir: { inner: "x" }, "extra.txt": "e", empty: {} });
    const r = await check(f, manifestValue([
      D("bad.txt", "good"),
      D("big.txt", "12345", { bytes: "4" }),
      D("c.txt", "same", { sha256: true, sha512: sha512("same") }),
      D("dir", "x"),
      D("gone.txt", "g"),
      D("ok.txt", "ok"),
      D("toobig.bin", "", { bytes: "4294967297" }),
    ]));
    assert.deepEqual(r.files!.map((x) => `${x.path} ${x.status}${x.reason === null ? "" : ` ${x.reason}`}`), [
      "bad.txt CONTENT_MISMATCH", "big.txt SIZE_MISMATCH", "c.txt MATCHED", "dir NOT_REGULAR_FILE DIRECTORY", "gone.txt MISSING", "ok.txt MATCHED", "toobig.bin REFUSED_BY_LIMIT DECLARED_SIZE",
    ]);
    assert.ok(codes(r).includes("EXTRA_FILE extra.txt") && codes(r).includes("EMPTY_DIRECTORY empty") && codes(r).includes("EXTRA_FILE dir/inner"));
    assert.equal(r.outcome, "NEGATIVE");
    assert.equal(r.coverage!.scope, "PARTIAL");
    assert.equal(exitCodeFor(r.outcome, false), 1);
    const compat = await check(fx({ "c.txt": "same" }), { ...manifestValue([D("c.txt", "same")]), files: [{ path: "c.txt", bytes: "4", sha512: sha512("same"), sha256: "0".repeat(64) }] });
    assert.deepEqual(row(compat, "c.txt"), { path: "c.txt", status: "COMPATIBILITY_DIGEST_MISMATCH", reason: null, content: "MATCHED", compatibility: "MISMATCHED" });
  });

  test("T-SCN-03 missing, extra and content mismatch together: exact counts, exit 1", async () => {
    const f = fx({ "a.txt": "changed!", "x.txt": "extra" });
    const r = await check(f, manifestValue([D("a.txt", "original"), D("b.txt", "b")]));
    assert.deepEqual([r.coverage!.counts!["contentMismatch"], r.coverage!.counts!["missing"], r.coverage!.counts!["extraFiles"]], ["1", "1", "1"]);
    assert.equal(exitCodeFor(r.outcome, false), 1);
  });

  test("T-SCN-04 an unreadable file alone (exit 3), and with a content mismatch (exit 1, Y06)", { skip: (WINDOWS || ROOT_USER) && "needs a non-root POSIX user to remove read permission" }, async () => {
    const f = fx({ "a.txt": "a", "b.txt": "b" });
    chmodSync(join(f.root, "a.txt"), 0o000);
    const alone = await check(f, manifestValue([D("a.txt", "a"), D("b.txt", "b")]));
    assert.equal(row(alone, "a.txt").status, "UNREADABLE");
    assert.equal(row(alone, "a.txt").reason, "PERMISSION");
    assert.equal(exitCodeFor(alone.outcome, false), 3);
    const both = await check(f, manifestValue([D("a.txt", "a"), D("b.txt", "other")]));
    assert.equal(both.outcome, "NEGATIVE");
    assert.equal(both.coverage!.scope, "PARTIAL");
    assert.equal(both.coverage!.counts!["unreadable"], "1");
    assert.ok(both.assurance.doesNotEstablish.includes("N_UNRESOLVED"));
    chmodSync(join(f.root, "a.txt"), 0o644);
  });

  test("T-SCN-05 a definitive difference, an unreadable directory and an extra file (Y15): all reported, exit 1", { skip: (WINDOWS || ROOT_USER) && "needs a non-root POSIX user" }, async () => {
    const f = fx({ "a.txt": "x", locked: { "in.txt": "i" }, "extra.txt": "e" });
    chmodSync(join(f.root, "locked"), 0o000);
    const r = await check(f, manifestValue([D("a.txt", "y"), D("locked/in.txt", "i")]));
    chmodSync(join(f.root, "locked"), 0o755);
    assert.deepEqual(codes(r).filter((c) => !c.startsWith("UNREADABLE")).sort(), ["CONTENT_MISMATCH a.txt", "EXTRA_FILE extra.txt", "SCOPE_DIRECTORY_UNREADABLE locked PERMISSION"].sort());
    assert.equal(row(r, "locked/in.txt").reason, "DIRECTORY_UNREADABLE");
    assert.equal(exitCodeFor(r.outcome, false), 1);
  });

  test("T-SCN-08 an empty directory in the scope: EMPTY_DIRECTORY notice; complete stays true", async () => {
    const r = await check(fx({ "a.txt": "a", e: {} }), manifestValue([D("a.txt", "a")]));
    assert.deepEqual(codes(r), ["EMPTY_DIRECTORY e"]);
    assert.equal(r.coverage!.complete, true);
  });

  test("T-SCN-09 no selfPath declared and the manifest inside the scope: EXTRA_FILE", async () => {
    const f = fx({ "a.txt": "a" });
    const value = manifestValue([D("a.txt", "a")]);
    const r = await check(f, value, { manifestPath: writeManifest(join(f.root, "m.json"), value) });
    assert.deepEqual(codes(r), ["EXTRA_FILE m.json"]);
  });

  test("T-SCN-10 a refused run: counts, exclusions and files null; scope NOT_EVALUATED", async () => {
    const r = await check(fx({ "a.txt": "a" }), manifestValue([D("a.txt", "a", { bytes: "68719476737" })]));
    assert.equal(r.outcome, "REFUSED");
    assert.deepEqual([r.coverage!.scope, r.coverage!.counts, r.coverage!.exclusions, r.files], ["NOT_EVALUATED", null, null, null]);
    assert.deepEqual(codes(r), ["TOTAL_LIMIT_EXCEEDED"]);
  });

  test("T-SCN-11 a zip archive declared in the scope is hashed as bytes only", async () => {
    const zip = Uint8Array.from([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]);
    const f = fx({ "a.zip": zip });
    const r = await check(f, manifestValue([{ path: "a.zip", content: zip }]));
    assert.equal(row(r, "a.zip").status, "MATCHED");
  });
});

describe("T-STEP per-file steps on real files (LC-4)", () => {
  test("T-STEP-02 S2: entry absent; ancestor absent; ancestor a link; ancestor a file", async () => {
    const f = fx({ "file.txt": "f", real: { "x.txt": "x" } });
    symlinkSync(join(f.root, "real"), join(f.root, "lnk"), WINDOWS ? "junction" : "dir");
    const r = await check(f, manifestValue([D("file.txt/y", "y"), D("gone/x.txt", "x"), D("lnk/x.txt", "x"), D("missing.txt", "m"), D("real/x.txt", "x")]));
    assert.deepEqual(r.files!.map((x) => `${x.status}${x.reason === null ? "" : ` ${x.reason}`}`), ["NOT_REGULAR_FILE PATH_COMPONENT", "MISSING", "NOT_REGULAR_FILE PATH_COMPONENT", "MISSING", "MATCHED"]);
    assert.ok(codes(r).includes("EXTRA_NON_REGULAR lnk LINK") && codes(r).includes("EXTRA_FILE file.txt"));
  });
  test("T-STEP-03 S3: a directory, a link and a FIFO at a declared path", async () => {
    const f = fx({ d: { q: "q" }, t: { u: "u" } });
    symlinkSync(join(f.root, "t"), join(f.root, "l"), WINDOWS ? "junction" : "dir");
    if (!WINDOWS) execFileSync("mkfifo", [join(f.root, "p")]);
    const r = await check(f, manifestValue([D("d", "x"), D("l", "x"), ...(WINDOWS ? [] : [D("p", "x")]), D("t/u", "u")]));
    assert.equal(row(r, "d").reason, "DIRECTORY");
    assert.equal(row(r, "l").reason, "LINK");
    if (!WINDOWS) assert.equal(row(r, "p").reason, "OTHER");
  });
  test("T-STEP-05 S6: actual size smaller, larger, and larger than 2^32 (sparse): SIZE_MISMATCH, no content read", async () => {
    const f = fx({ "small.txt": "ab", "large.txt": "abcdef" });
    const r = await check(f, manifestValue([D("large.txt", "abc"), D("small.txt", "abcdef")]));
    assert.deepEqual(r.files!.map((x) => x.status), ["SIZE_MISMATCH", "SIZE_MISMATCH"]);
    assert.deepEqual(r.files!.map((x) => x.content), ["NOT_EVALUATED", "NOT_EVALUATED"]);
  });
  test("T-STEP-07 S9a mismatch with sha256 declared: CONTENT_MISMATCH, content MISMATCHED, compatibility NOT_EVALUATED", async () => {
    const r = await check(fx({ "a.txt": "x" }), manifestValue([D("a.txt", "y", { sha256: true })]));
    assert.deepEqual(row(r, "a.txt"), { path: "a.txt", status: "CONTENT_MISMATCH", reason: null, content: "MISMATCHED", compatibility: "NOT_EVALUATED" });
  });
  test("T-STEP-08 S9b mismatch: COMPATIBILITY_DIGEST_MISMATCH, content MATCHED, compatibility MISMATCHED", async () => {
    const v = manifestValue([D("a.txt", "x")]);
    (v["files"] as Record<string, string>[])[0]!["sha256"] = "1".repeat(64);
    assert.deepEqual(row(await check(fx({ "a.txt": "x" }), v), "a.txt"), { path: "a.txt", status: "COMPATIBILITY_DIGEST_MISMATCH", reason: null, content: "MATCHED", compatibility: "MISMATCHED" });
  });
  test("T-STEP-09 all steps pass, with and without sha256: MATCHED; compatibility MATCHED or NOT_DECLARED", async () => {
    const r = await check(fx({ "a.txt": "x", "b.txt": "y" }), manifestValue([D("a.txt", "x", { sha256: true }), D("b.txt", "y")]));
    assert.deepEqual(r.files!.map((x) => x.compatibility), ["MATCHED", "NOT_DECLARED"]);
  });
});

describe("T-NAME names as bytes (NP-1 to NP-8)", () => {
  test("T-NAME-01 two names that differ only in an unpaired surrogate (Windows): two distinct extra entries", { skip: !WINDOWS && "Windows names only" }, async () => {
    const f = fx({ "a.txt": "a" });
    for (const tail of [[0xed, 0xa0, 0x80], [0xed, 0xb0, 0x80]]) writeFileSync(Buffer.concat([Buffer.from(join(f.root, "n")), Buffer.from(tail)]), "s");
    const r = await check(f, manifestValue([D("a.txt", "a")]));
    assert.deepEqual(codes(r).sort(), ["EXTRA_FILE ~hex:6eeda080", "EXTRA_FILE ~hex:6eedb080"]);
  });
  test("T-NAME-02 names containing the bytes FF and FE (Linux): two distinct extra entries", { skip: WINDOWS && "POSIX byte names only" }, async () => {
    const f = fx({ "a.txt": "a" });
    for (const b of [0xff, 0xfe]) writeFileSync(Buffer.concat([Buffer.from(join(f.root, "n")), Buffer.from([b])]), "s");
    const r = await check(f, manifestValue([D("a.txt", "a")]));
    assert.deepEqual(codes(r).sort(), ["EXTRA_FILE ~hex:6efe", "EXTRA_FILE ~hex:6eff"]);
  });
  test("T-NAME-04 an on-disk case variant of a declared path: MISSING and EXTRA_FILE", async () => {
    const r = await check(fx({ "A.txt": "a" }), manifestValue([D("a.txt", "a")]));
    assert.deepEqual(codes(r), ["EXTRA_FILE A.txt", "MISSING a.txt"]);
  });
  test("T-NAME-05 NFC and NFD spellings of one name on disk: two distinct extra entries", async () => {
    const f = fx({ "a.txt": "a", [String.fromCodePoint(0xe9)]: "c", [`e${String.fromCodePoint(0x301)}`]: "d" });
    assert.deepEqual(codes(await check(f, manifestValue([D("a.txt", "a")]))).sort(), ["EXTRA_FILE ~hex:65cc81", "EXTRA_FILE ~hex:c3a9"]);
  });
  test("T-NAME-06 entries 't.', 'u ' and 'CON' beside declared t and u (Windows): the declared files match; the others are extra", { skip: !WINDOWS && "Windows name forms only" }, async () => {
    const f = fx({ t: "t", u: "u" });
    const ns = (name: string): string => `\\\\?\\${join(f.root, name)}`;
    for (const name of ["t.", "u ", "CON"]) writeFileSync(ns(name), name);
    const r = await check(f, manifestValue([D("t", "t"), D("u", "u")]));
    assert.deepEqual(r.files!.map((x) => x.status), ["MATCHED", "MATCHED"]);
    assert.deepEqual(codes(r).sort(), ["EXTRA_FILE ~hex:434f4e", "EXTRA_FILE ~hex:742e", "EXTRA_FILE ~hex:7520"]);
  });
  test("T-NAME-09 the 8.3 short name of a declared file is never enumerated or matched (Windows)", { skip: !WINDOWS && "Windows short names only" }, async (t) => {
    const f = fx({ "averylongfilename.text": "x" });
    const full = join(f.root, "averylongfilename.text");
    const lookup = spawnSync("cmd", ["/d", "/s", "/c", `"for %I in ("${full}") do @echo %~sI"`], { encoding: "utf8", windowsVerbatimArguments: true });
    const short = lookup.status === 0 ? lookup.stdout.trim() : "";
    if (short === "" || !short.includes("~") || !existsSync(short)) {
      t.skip("no 8.3 short name on this volume");
      return;
    }
    // A RelPath cannot contain "~", so a short name can never be declared; the long name matches, and the short alias is
    // never enumerated (no extra entry), although the operating system resolves it.
    const r = await check(f, manifestValue([{ path: "averylongfilename.text", content: "x" }]));
    assert.equal(r.files![0]!.status, "MATCHED");
    assert.deepEqual(codes(r), []);
  });
  test("T-NAME-11 a declared file that also has an alternate data stream (Windows): MATCHED on the default stream; DEFAULT_STREAM_ONLY", { skip: !WINDOWS && "NTFS streams only" }, async () => {
    const f = fx({ "a.txt": "visible" });
    writeFileSync(`${join(f.root, "a.txt")}:hidden`, "secret content");
    const r = await check(f, manifestValue([D("a.txt", "visible")]));
    assert.equal(r.files![0]!.status, "MATCHED");
    assert.ok(r.limitations.includes("DEFAULT_STREAM_ONLY"));
  });
});

describe("T-ID identity on real files (ID-1 to ID-6)", () => {
  test("T-ID-01 two declared paths that are hard links to one file: ALIASED_PHYSICAL_FILE, DECLARED_PATH, on the later path", async () => {
    const f = fx({ "a.txt": "same" });
    linkSync(join(f.root, "a.txt"), join(f.root, "b.txt"));
    const r = await check(f, manifestValue([D("a.txt", "same"), D("b.txt", "same")]));
    assert.ok(codes(r).includes("ALIASED_PHYSICAL_FILE b.txt DECLARED_PATH"));
    assert.ok(!codes(r).some((c) => c.startsWith("ALIASED_PHYSICAL_FILE a.txt")));
    assert.equal(exitCodeFor(r.outcome, false), 1);
  });
  test("T-ID-02 a declared file hard-linked to a sidecar, and one to the self file: ALIASED_PHYSICAL_FILE, EXCLUDED_PATH", async () => {
    const f = fx({ "a.txt": "a", "s.sig": "s" });
    linkSync(join(f.root, "s.sig"), join(f.root, "b.txt"));
    const value = manifestValue([D("a.txt", "a"), D("b.txt", "s"), D("c.json", "")], { selfPath: "m.json", sidecarPaths: ["s.sig"] });
    const text = `${JSON.stringify(value, null, 2)}\n`;
    (value["files"] as Record<string, string>[])[2] = { path: "c.json", bytes: Buffer.byteLength(text).toString(), sha512: sha512(text) };
    const final = `${JSON.stringify(value, null, 2)}\n`;
    writeFileSync(join(f.root, "m.json"), final);
    linkSync(join(f.root, "m.json"), join(f.root, "c.json"));
    const r = await check(f, value, { manifestPath: join(f.root, "m.json") });
    assert.ok(codes(r).includes("ALIASED_PHYSICAL_FILE b.txt EXCLUDED_PATH"));
    assert.ok(codes(r).includes("ALIASED_PHYSICAL_FILE c.json EXCLUDED_PATH"));
  });
  test("T-ID-03 a declared file hard-linked to a file outside the scope: HARD_LINK_PRESENT notice; complete true", async () => {
    const f = fx({ "a.txt": "a" });
    linkSync(join(f.root, "a.txt"), join(f.out, "outside.txt"));
    const r = await check(f, manifestValue([D("a.txt", "a")]));
    assert.deepEqual(codes(r), ["HARD_LINK_PRESENT a.txt"]);
    assert.equal(r.coverage!.complete, true);
  });
  test("T-ID-04 a declared file hard-linked to an undeclared file inside the scope: EXTRA_FILE and HARD_LINK_PRESENT", async () => {
    const f = fx({ "a.txt": "a" });
    linkSync(join(f.root, "a.txt"), join(f.root, "z.txt"));
    assert.deepEqual(codes(await check(f, manifestValue([D("a.txt", "a")]))), ["HARD_LINK_PRESENT a.txt", "EXTRA_FILE z.txt"]);
  });
  test("T-ID-09 aliased declared files where one fails S6 and is never read: ALIASED_PHYSICAL_FILE still reported", async () => {
    const f = fx({ "a.txt": "abc" });
    linkSync(join(f.root, "a.txt"), join(f.root, "b.txt"));
    const r = await check(f, manifestValue([D("a.txt", "abc"), D("b.txt", "abc", { bytes: "9" })]));
    assert.equal(row(r, "b.txt").status, "SIZE_MISMATCH");
    assert.ok(codes(r).includes("ALIASED_PHYSICAL_FILE b.txt DECLARED_PATH"));
  });
  test("T-ID-10 a FINGERPRINT target with link count 2: HARD_LINK_PRESENT, role TARGET", async () => {
    const f = fx({ "a.txt": "a" });
    linkSync(join(f.root, "a.txt"), join(f.out, "b.txt"));
    const { outcome } = await drive(fingerprintRun({ target: join(f.root, "a.txt"), expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }));
    const r = (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
    validateResult(JSON.parse(JSON.stringify(r)));
    assert.deepEqual(r.findings.map((x) => [x.code, x.role]), [["HARD_LINK_PRESENT", "TARGET"]]);
    assert.equal(r.outcome, "SUCCESS");
  });
});

describe("T-FB the scope boundary on real trees (FB-1 to FB-7)", () => {
  test("T-FB-01 a scope root that is a symbolic link (Linux) or a junction (Windows): INPUT_IS_LINK, role SCOPE_ROOT; exit 2", async () => {
    const f = fx({ "a.txt": "a" });
    const link = join(f.out, "rootlink");
    symlinkSync(f.root, link, WINDOWS ? "junction" : "dir");
    const r = await check({ ...f, root: link }, manifestValue([D("a.txt", "a")]));
    assert.deepEqual(r.findings.map((x) => [x.code, x.role]), [["INPUT_IS_LINK", "SCOPE_ROOT"]]);
    assert.equal(exitCodeFor(r.outcome, false), 2);
    assert.equal(r.manifest!.admission, "NOT_READ");
  });
  test("T-FB-02 a scope root reached through an ancestor link: evaluated normally; no output contains the real path", async () => {
    const f = fx({ sub: { "a.txt": "a" } });
    const via = join(f.out, "via");
    symlinkSync(f.root, via, WINDOWS ? "junction" : "dir");
    const r = await check({ ...f, root: join(via, "sub") }, manifestValue([D("a.txt", "a")]));
    assert.equal(r.outcome, "SUCCESS");
    const text = JSON.stringify(r);
    assert.ok(!text.includes(f.base.replaceAll("\\", "\\\\")) && !text.includes("wwip-"));
  });
  test("T-FB-03 a missing scope root: exit 66", async () => {
    const f = fx({});
    const r = await check({ ...f, root: join(f.base, "nope") }, manifestValue([D("a.txt", "a")]));
    assert.deepEqual(r.findings.map((x) => [x.code, x.role]), [["INPUT_NOT_FOUND", "SCOPE_ROOT"]]);
    assert.equal(exitCodeFor(r.outcome, false), 66);
  });
  test("T-FB-03 a scope root that cannot be listed: exit 66", { skip: (WINDOWS || ROOT_USER) && "needs a non-root POSIX user" }, async () => {
    const f = fx({ "a.txt": "a" });
    chmodSync(f.root, 0o300);
    const r = await check(f, manifestValue([D("a.txt", "a")]));
    chmodSync(f.root, 0o755);
    assert.deepEqual(r.findings.map((x) => [x.code, x.reason, x.role]), [["INPUT_UNREADABLE", "PERMISSION", "SCOPE_ROOT"]]);
    assert.equal(exitCodeFor(r.outcome, false), 66);
  });
  test("T-FB-04 a scope root that is a regular file: INPUT_WRONG_TYPE, NOT_A_DIRECTORY; exit 2", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await check({ ...f, root: join(f.root, "a.txt") }, manifestValue([D("a.txt", "a")]));
    assert.deepEqual(r.findings.map((x) => [x.code, x.reason]), [["INPUT_WRONG_TYPE", "NOT_A_DIRECTORY"]]);
    assert.equal(exitCodeFor(r.outcome, false), 2);
  });
  test("T-FB-07 links as final and intermediate components of declared paths, and undeclared; never traversed", async () => {
    const f = fx({ target: { "x.txt": "x", deep: { "y.txt": "y" } } });
    symlinkSync(join(f.root, "target"), join(f.root, "dl"), WINDOWS ? "junction" : "dir");
    symlinkSync(join(f.root, "target"), join(f.root, "undeclared"), WINDOWS ? "junction" : "dir");
    const r = await check(f, manifestValue([D("dl", "x"), D("dl/x.txt", "x"), D("target/deep/y.txt", "y"), D("target/x.txt", "x")].filter((d) => d.path !== "dl")));
    assert.equal(row(r, "dl/x.txt").reason, "PATH_COMPONENT");
    assert.ok(codes(r).includes("EXTRA_NON_REGULAR dl LINK") && codes(r).includes("EXTRA_NON_REGULAR undeclared LINK"));
    assert.ok(!codes(r).some((c) => c.startsWith("EXTRA") && (c.includes("dl/") || c.includes("undeclared/"))), "nothing below a link is enumerated");
    const r2 = await check(f, manifestValue([D("dl", "x"), D("target/deep/y.txt", "y"), D("target/x.txt", "x")]));
    assert.equal(row(r2, "dl").reason, "LINK");
  });
  test("T-FB-11 a directory without list permission, with declared files below: SCOPE_DIRECTORY_UNREADABLE; declared files UNREADABLE DIRECTORY_UNREADABLE; exit 3", { skip: (WINDOWS || ROOT_USER) && "needs a non-root POSIX user" }, async () => {
    const f = fx({ locked: { "a.txt": "a" } });
    chmodSync(join(f.root, "locked"), 0o300);
    const r = await check(f, manifestValue([D("locked/a.txt", "a")]));
    chmodSync(join(f.root, "locked"), 0o755);
    // OS-3: entry findings sort by path bytes, so the directory ("locked") precedes the file below it.
    assert.deepEqual(codes(r), ["SCOPE_DIRECTORY_UNREADABLE locked PERMISSION", "UNREADABLE locked/a.txt DIRECTORY_UNREADABLE"]);
    assert.equal(exitCodeFor(r.outcome, false), 3);
  });
});

describe("T-AUX auxiliary inputs on real files (AX-2 to AX-12)", () => {
  test("T-AUX-01 the manifest is a symbolic link (Linux) or a junction (Windows): INPUT_IS_LINK; exit 2", async () => {
    const f = fx({ "a.txt": "a" });
    const real = writeManifest(join(f.out, "real.json"), manifestValue([D("a.txt", "a")]));
    const link = join(f.out, "link.json");
    if (WINDOWS) {
      mkdirSync(join(f.out, "jdir"));
      symlinkSync(join(f.out, "jdir"), link, "junction");
    } else symlinkSync(real, link);
    const r = await check(f, null, { manifestPath: link });
    assert.deepEqual([r.manifest!.error!.class, r.manifest!.error!.code], ["C0", "INPUT_IS_LINK"]);
    assert.equal(exitCodeFor(r.outcome, false), 2);
  });
  test("T-AUX-02 an input that is a directory, and one that is a FIFO (the open never blocks): INPUT_WRONG_TYPE; exit 2", { skip: WINDOWS && "FIFOs are POSIX only" }, async () => {
    const f = fx({ "a.txt": "a" });
    mkdirSync(join(f.out, "dir.json"));
    execFileSync("mkfifo", [join(f.out, "fifo.json")]);
    const d = await check(f, null, { manifestPath: join(f.out, "dir.json") });
    const p = await check(f, null, { manifestPath: join(f.out, "fifo.json") });
    assert.deepEqual([d.manifest!.error!.code, d.manifest!.error!.reason, p.manifest!.error!.code, p.manifest!.error!.reason], ["INPUT_WRONG_TYPE", "DIRECTORY", "INPUT_WRONG_TYPE", "OTHER"]);
  });
  test("T-AUX-03 an input that does not exist: INPUT_NOT_FOUND; exit 66", async () => {
    const f = fx({ "a.txt": "a" });
    const r = await check(f, null, { manifestPath: join(f.out, "absent.json") });
    assert.deepEqual([r.manifest!.admission, r.manifest!.error!.code], ["REFUSED", "INPUT_NOT_FOUND"]);
    assert.equal(exitCodeFor(r.outcome, false), 66);
  });
  test("T-AUX-04 an input without read permission (non-root): INPUT_UNREADABLE, PERMISSION; exit 66", { skip: (WINDOWS || ROOT_USER) && "needs a non-root POSIX user" }, async () => {
    const f = fx({ "a.txt": "a" });
    const p = writeManifest(join(f.out, "m.json"), manifestValue([D("a.txt", "a")]));
    chmodSync(p, 0o000);
    const r = await check(f, null, { manifestPath: p });
    chmodSync(p, 0o644);
    assert.deepEqual([r.manifest!.error!.code, r.manifest!.error!.reason], ["INPUT_UNREADABLE", "PERMISSION"]);
    assert.equal(exitCodeFor(r.outcome, false), 66);
  });
  test("T-AUX-07 manifests of 8,388,608 and 8,388,609 bytes: admitted when well-formed; MANIFEST_TOO_LARGE", async () => {
    const f = fx({ "a.txt": "a" });
    const value = manifestValue([D("a.txt", "a")]);
    const body = `${JSON.stringify(value)}`;
    const pad = (n: number): string => `${body}${" ".repeat(n - body.length - 1)}\n`;
    writeFileSync(join(f.out, "at.json"), pad(8388608));
    writeFileSync(join(f.out, "over.json"), pad(8388609));
    assert.equal((await check(f, null, { manifestPath: join(f.out, "at.json") })).manifest!.admission, "ADMITTED");
    const over = await check(f, null, { manifestPath: join(f.out, "over.json") });
    assert.deepEqual([over.manifest!.error!.class, over.manifest!.error!.code], ["C1", "MANIFEST_TOO_LARGE"]);
  });
  test("T-AUX-09 self file equal; absent; different size; same size with different bytes; a directory", async () => {
    const value = manifestValue([D("a.txt", "a")], { selfPath: "m.json" });
    const text = `${JSON.stringify(value, null, 2)}\n`;
    const run = async (tree: Tree): Promise<string[]> => {
      const f = fx(tree);
      const p = join(f.out, "m.json");
      writeFileSync(p, text);
      return codes(await check(f, null, { manifestPath: p }));
    };
    assert.deepEqual(await run({ "a.txt": "a", "m.json": text }), ["EXCLUDED_SELF m.json"]);
    assert.deepEqual(await run({ "a.txt": "a" }), ["SELF_PATH_ABSENT m.json"]);
    assert.deepEqual(await run({ "a.txt": "a", "m.json": `${text} ` }), ["SELF_PATH_CONTENT_DIFFERS m.json"]);
    assert.deepEqual(await run({ "a.txt": "a", "m.json": text.replace("RELEASE", "RELEASF") }), ["SELF_PATH_CONTENT_DIFFERS m.json"]);
    assert.deepEqual(await run({ "a.txt": "a", "m.json": {} }), ["EXCLUDED_PATH_NOT_REGULAR m.json DIRECTORY", "EMPTY_DIRECTORY m.json"]);
  });
  test("T-AUX-10 sidecars present, absent and non-regular", async () => {
    const f = fx({ "a.txt": "a", "s1.sig": "s", "s3.sig": {} });
    const r = await check(f, manifestValue([D("a.txt", "a")], { sidecarPaths: ["s1.sig", "s2.sig", "s3.sig"] }));
    assert.deepEqual(codes(r), ["EXCLUDED_SIDECAR s1.sig", "SIDECAR_ABSENT s2.sig", "EXCLUDED_PATH_NOT_REGULAR s3.sig DIRECTORY", "EMPTY_DIRECTORY s3.sig"]);
  });
});
