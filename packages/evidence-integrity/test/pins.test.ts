/**
 * The pinned-set tool (T-PIN): scripts/evidence-pins.ts and its pure rules in src/core/pins.ts. The tool is tooling
 * above the offline verifier and no part of WWIP 0.1; these tests pin the pin-list grammar, the closed command line,
 * the cross-check of what the verifier returns, the exit precedence, the refusals that keep a pin list apart from the
 * material it is used on, and the limits of those refusals. Every refusal has a passing control beside it.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { canonicalize } from "../../mcp/src/canonical.ts";
import {
  PIN_LIMITS, PINS_REPORT_TYPE, admitPinList, entryReport, exitForPinsCode, isInsideOrEqual, outsideByIdentity, parsePinsCommandLine, readVerifierRun, renderPinsReport, setReport, stoppedReport,
  type EntryRun, type PinEntry, type PinsReport,
} from "../src/core/pins.ts";
import { TAGS } from "../src/core/vocabulary.ts";
import { l1Digest } from "../src/node/identity.ts";
import { ROOT, WINDOWS, fixture, manifestValue, runBuild, runCli, sha512, testBuild, writeManifest, type CliRun, type Fixture, type Tree } from "./support/harness.ts";
import { validateResult } from "./support/schema.ts";

const PINS_CLI = join(ROOT, "scripts", "evidence-pins.ts");
const SELF = "MANIFEST.wwip.json";
const ID_A = "a".repeat(128);
const ID_B = "b".repeat(128);
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});

/** A package in the published layout: one file and a manifest that declares it and itself. Returns its identity. */
function makePackage(dir: string, content: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "data.txt"), content);
  const value = manifestValue([{ path: "data.txt", content }], { selfPath: SELF, subject: { kind: "EVIDENCE_PACKAGE", id: "pins-test" } });
  writeManifest(join(dir, SELF), value);
  return l1Digest(TAGS.manifest, value).digest;
}

/** A base directory (the fixture's scope) holding the named packages, and their identities. */
function base(names: readonly string[], tree: Tree = {}): { f: Fixture; ids: Record<string, string> } {
  const f = fixture(tree);
  fixtures.push(f);
  const ids: Record<string, string> = {};
  for (const n of names) ids[n] = makePackage(join(f.root, ...n.split("/")), `content of ${n}\n`);
  return { f, ids };
}
const line = (id: string, name: string): string => `${id}  ${name}/${SELF}\n`;
function writePins(f: Fixture, text: string, name = "evidence.pins"): string {
  const p = join(f.out, name);
  writeFileSync(p, text);
  return p;
}

function runPins(args: readonly string[]): CliRun {
  const r = spawnSync(process.execPath, [PINS_CLI, ...args], { encoding: "utf8", timeout: 120000 });
  return { code: r.status, stdout: String(r.stdout ?? ""), stderr: String(r.stderr ?? "") };
}
function report(pins: string, baseDir: string): { code: number | null; r: PinsReport; run: CliRun } {
  const run = runPins(["check", "--pins", pins, "--base", baseDir, "--json"]);
  assert.ok(run.stdout.endsWith("\n") && run.stdout.length > 1, run.stderr);
  const r = JSON.parse(run.stdout) as PinsReport;
  assert.equal(run.stdout, `${canonicalize(r)}\n`, "the report is its JCS-WW text and one LF");
  assert.equal(r.type, PINS_REPORT_TYPE);
  assert.equal(String(run.code), r.exit, "the process exit code is the report's exit");
  return { code: run.code, r, run };
}
const rows = (r: PinsReport): string[] => r.entries.map((e) => `${e.exit} ${e.condition ?? "-"} ${e.result === null ? "-" : String(e.result["outcome"])} ${e.path}`);
function hasNumber(v: unknown): boolean {
  if (typeof v === "number") return true;
  if (Array.isArray(v)) return v.some(hasNumber);
  return v !== null && typeof v === "object" && Object.values(v).some(hasNumber);
}

describe("T-PIN the pin list (src/core/pins.ts)", () => {
  test("T-PIN-01 an admitted list gives each entry its line, identity, RelPath, root segments and manifest name, in the list's order", () => {
    const a = admitPinList(utf8(`${ID_B}  evidence/pkg-2/${SELF}\n${ID_A}  ${SELF}\n${ID_A}  a/b/c/m.json\n`));
    assert.ok(a.ok);
    assert.deepEqual(a.entries, [
      { line: "1", identity: ID_B, path: `evidence/pkg-2/${SELF}`, root: ["evidence", "pkg-2"], manifest: SELF },
      { line: "2", identity: ID_A, path: SELF, root: [], manifest: SELF },
      { line: "3", identity: ID_A, path: "a/b/c/m.json", root: ["a", "b", "c"], manifest: "m.json" },
    ] satisfies PinEntry[]);
  });

  test("T-PIN-02 a list is refused, never repaired: every malformed form gives its code, reason and line, and the first failing line and reason win", () => {
    const ok = `${ID_A}  a/m.json\n`;
    const cases: [string, Uint8Array, string][] = [
      ["an empty file", utf8(""), "PINS_MALFORMED EMPTY - -"],
      ["no final LF", utf8(ok.slice(0, -1)), "PINS_MALFORMED FINAL_NEWLINE - -"],
      ["CRLF line ends", utf8(ok.replace("\n", "\r\n")), "PINS_MALFORMED CARRIAGE_RETURN - -"],
      ["a blank line", utf8(`${ok}\n`), "PINS_MALFORMED EMPTY_LINE - 2"],
      ["only a line end", utf8("\n"), "PINS_MALFORMED EMPTY_LINE - 1"],
      ["a comment line", utf8(`# pins\n${ok}`), "PINS_MALFORMED DIGEST_LENGTH - 1"],
      ["a value of SHA-256 length", utf8(`${"a".repeat(64)}  a/m.json\n`), "PINS_MALFORMED DIGEST_LENGTH - 1"],
      ["129 characters", utf8(`${"a".repeat(129)}  a/m.json\n`), "PINS_MALFORMED DIGEST_LENGTH - 1"],
      ["upper-case hexadecimal", utf8(`${"A".repeat(128)}  a/m.json\n`), "PINS_MALFORMED DIGEST_CHARACTER - 1"],
      ["a 0x prefix inside the length", utf8(`0x${"a".repeat(126)}  a/m.json\n`), "PINS_MALFORMED DIGEST_CHARACTER - 1"],
      ["one space", utf8(`${ID_A} a/m.json\n`), "PINS_MALFORMED SEPARATOR - 1"],
      ["the binary marker", utf8(`${ID_A} *a/m.json\n`), "PINS_MALFORMED SEPARATOR - 1"],
      ["a tab", utf8(`${ID_A}\ta/m.json\n`), "PINS_MALFORMED DIGEST_LENGTH - 1"],
      ["no path", utf8(`${ID_A}  \n`), "PINS_MALFORMED PATH EMPTY_SEGMENT 1"],
      ["a parent segment", utf8(`${ID_A}  ../a/m.json\n`), "PINS_MALFORMED PATH DOT_SEGMENT 1"],
      ["an absolute path", utf8(`${ID_A}  /a/m.json\n`), "PINS_MALFORMED PATH EMPTY_SEGMENT 1"],
      ["a backslash", utf8(`${ID_A}  a\\m.json\n`), "PINS_MALFORMED PATH CHARACTER 1"],
      ["a drive letter", utf8(`${ID_A}  C:/a/m.json\n`), "PINS_MALFORMED PATH CHARACTER 1"],
      ["a commercial at", utf8(`${ID_A}  @scope/m.json\n`), "PINS_MALFORMED PATH CHARACTER 1"],
      ["a third space", utf8(`${ID_A}   a/m.json\n`), "PINS_MALFORMED PATH CHARACTER 1"],
      ["a trailing space", utf8(`${ID_A}  a/m.json \n`), "PINS_MALFORMED PATH CHARACTER 1"],
      ["a reserved device name", utf8(`${ID_A}  NUL/m.json\n`), "PINS_MALFORMED PATH RESERVED_NAME 1"],
      ["a non-ASCII name", utf8(`${ID_A}  caf\u00e9/m.json\n`), "PINS_MALFORMED PATH CHARACTER 1"],
      ["the same path twice", utf8(`${ok}${ID_B}  a/m.json\n`), "PINS_MALFORMED DUPLICATE_PATH - 2"],
      ["paths equal after case folding", utf8(`${ok}${ID_B}  A/M.json\n`), "PINS_MALFORMED DUPLICATE_PATH - 2"],
      ["a byte order mark", new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(ok)]), "BOM_NOT_ALLOWED - - -"],
      ["ill-formed UTF-8", new Uint8Array([...utf8(ok), 0xff, 0x0a]), "INVALID_UTF8 - - -"],
      ["two faults: the earlier line is reported", utf8(`${ID_A} a/m.json\n${"z".repeat(128)}  b/m.json\n`), "PINS_MALFORMED SEPARATOR - 1"],
      ["two faults in one line: the digest before the path", utf8(`${"A".repeat(128)}  ../m.json\n`), "PINS_MALFORMED DIGEST_CHARACTER - 1"],
    ];
    for (const [name, bytes, want] of cases) {
      const a = admitPinList(bytes);
      assert.ok(!a.ok, name);
      assert.equal(`${a.error.code} ${a.error.reason ?? "-"} ${a.error.pathReason ?? "-"} ${a.error.line ?? "-"}`, want, name);
    }
    // Limits, each with the largest admitted input beside it.
    const many = (n: number): Uint8Array => utf8(Array.from({ length: n }, (_, i) => `${ID_A}  p${String(i)}/m.json\n`).join(""));
    assert.ok(admitPinList(many(PIN_LIMITS.entries)).ok);
    const tooMany = admitPinList(many(PIN_LIMITS.entries + 1));
    assert.ok(!tooMany.ok && tooMany.error.code === "PINS_TOO_MANY_ENTRIES");
    const tooLarge = admitPinList(new Uint8Array(PIN_LIMITS.listBytes + 1).fill(0x61));
    assert.ok(!tooLarge.ok && tooLarge.error.code === "PINS_TOO_LARGE");
    assert.ok(admitPinList(utf8(ok)).ok, "control: the well-formed line is admitted");
  });

  test("T-PIN-03 the command line is closed: one command, two required options, one flag, exact spellings", () => {
    const usage = (argv: string[]): string => {
      const inv = parsePinsCommandLine(argv);
      return inv.kind === "usage" ? inv.code : inv.kind;
    };
    assert.deepEqual(parsePinsCommandLine(["check", "--base", "b", "--json", "--pins", "p"]), { kind: "check", pins: "p", base: "b", json: true });
    assert.deepEqual(parsePinsCommandLine(["check", "--pins", "p", "--base", "b"]), { kind: "check", pins: "p", base: "b", json: false });
    assert.deepEqual(parsePinsCommandLine(["check", "--pins", "--json", "--base", "b"]), { kind: "check", pins: "--json", base: "b", json: false }, "a value option takes the next argument, whatever it is");
    assert.equal(usage([]), "UNKNOWN_COMMAND");
    assert.equal(usage(["verify"]), "UNKNOWN_COMMAND");
    assert.equal(usage(["--json"]), "UNKNOWN_COMMAND");
    assert.equal(usage(["check", "--pins", "p", "--base", "b", "--expect-manifest", "x"]), "UNKNOWN_OPTION");
    assert.equal(usage(["check", "--pins=p", "--base", "b"]), "UNKNOWN_OPTION");
    assert.equal(usage(["check", "--pins", "p", "--base", "b", "--sha256"]), "UNKNOWN_OPTION");
    assert.equal(usage(["check", "--pins", "p"]), "MISSING_ARGUMENT");
    assert.equal(usage(["check", "--base", "b", "--pins"]), "MISSING_ARGUMENT");
    assert.equal(usage(["check", "--pins", "p", "--base", "b", "--json", "--json"]), "REPEATED_OPTION");
    assert.equal(usage(["check", "--pins", "p", "--base", "b", "extra"]), "UNEXPECTED_ARGUMENT");
    assert.equal(usage(["check", "--pins", `p${String.fromCharCode(0xfffd)}`, "--base", "b"]), "ARGUMENT_NOT_REPRESENTABLE");
    assert.equal(usage(["check", "--pins", "p", "--base", `b${String.fromCharCode(0xd800)}`]), "ARGUMENT_NOT_REPRESENTABLE");
    assert.equal(usage(["--help"]), "help");
    assert.equal(usage(["--version"]), "version");
    assert.equal(usage(["--help", "--json"]), "UNKNOWN_OPTION");
    assert.equal(usage(["--version", "x"]), "UNEXPECTED_ARGUMENT");
  });

  test("T-PIN-04 a verifier run is taken only when its exit code and its result agree; a run without the pinned comparison is never read as success", () => {
    const { f, ids } = base(["a"]);
    const dir = join(f.root, "a");
    const args = ["check", "--manifest", join(dir, SELF), "--root", dir];
    const pinned = runCli([...args, "--expect-manifest", ids["a"]!, "--json"]);
    const unanchored = runCli([...args, "--json"]);
    const mismatch = runCli([...args, "--expect-manifest", ID_A, "--json"]);
    // A fingerprint that matched an expected value given as an argument: only its operation tells it from a pinned check.
    const fingerprint = runCli(["fingerprint", join(dir, "data.txt"), "--expect-sha512", sha512("content of a\n"), "--json"]);
    // A check whose expected value came from a sums file (here outside the scope): MATCH, but not from this tool's argument.
    const sumsFile = join(f.out, "a.identity.txt");
    writeFileSync(sumsFile, `${ids["a"]!}  ${SELF}\n`);
    const fromSums = runCli([...args, "--expect-sums", sumsFile, "--json"]);
    // A fingerprint that differed from its expected value: exit 1 and outcome NEGATIVE agree, but it is not a manifest check.
    const fingerprintMismatch = runCli(["fingerprint", join(dir, "data.txt"), "--expect-sha512", ID_A, "--json"]);
    assert.deepEqual([pinned.code, unanchored.code, mismatch.code, fingerprint.code, fromSums.code, fingerprintMismatch.code], [0, 0, 1, 0, 0, 1]);
    assert.match(fingerprintMismatch.stdout, /"source":"ARGUMENT".*"operation":"FINGERPRINT","outcome":"NEGATIVE"/);
    assert.match(fingerprint.stdout, /"comparison":"MATCH".*"source":"ARGUMENT".*"operation":"FINGERPRINT"/);
    assert.match(fromSums.stdout, /"comparison":"MATCH","error":null,"source":"SUMS_FILE"/);
    const bytes = (s: string): Uint8Array => utf8(s);

    const good = readVerifierRun(0, bytes(pinned.stdout));
    assert.deepEqual([good.exit, good.condition], [0, null]);
    validateResult(good.result);
    const negative = readVerifierRun(1, bytes(mismatch.stdout));
    assert.deepEqual([negative.exit, negative.condition, negative.result!["outcome"]], [1, null, "NEGATIVE"]);

    const failed: EntryRun = { exit: 70, condition: "VERIFIER_FAILED", result: null };
    const refused: [string, number | null, string][] = [
      ["an unanchored success (no expectation was compared)", 0, unanchored.stdout],
      ["a negative result with exit 0", 0, mismatch.stdout],
      ["a success result with exit 1", 1, pinned.stdout],
      ["a success result with exit 3", 3, pinned.stdout],
      ["a fingerprint result that matched its own expected value", 0, fingerprint.stdout],
      ["a fingerprint result whose exit code and outcome agree", 1, fingerprintMismatch.stdout],
      ["a success whose expected value did not come from the argument", 0, fromSums.stdout],
      ["no exit status (the process was terminated)", null, pinned.stdout],
      ["a usage exit", 64, ""],
      ["an internal-error exit", 70, pinned.stdout],
      ["an output-failed exit", 73, pinned.stdout],
      ["an exit code outside the contract", 4, pinned.stdout],
      ["no final LF", 0, pinned.stdout.slice(0, -1)],
      ["two results", 0, pinned.stdout + pinned.stdout],
      ["a duplicate member", 0, pinned.stdout.replace('{"assurance"', '{"outcome":"SUCCESS","assurance"')],
      ["not JSON", 0, "SUCCESS\n"],
      ["an array", 0, "[]\n"],
      ["another result version", 0, pinned.stdout.replace('"resultVersion":"0.1"', '"resultVersion":"0.2"')],
      ["another type", 0, pinned.stdout.replace("verification-result", "receipt")],
      ["an unknown outcome", 0, pinned.stdout.replace('"outcome":"SUCCESS"', '"outcome":"VERIFIED"')],
      ["a comparison that is not MATCH", 0, pinned.stdout.replace('"comparison":"MATCH"', '"comparison":"NOT_COMPARED"')],
      ["exit 0 with another assurance case", 0, pinned.stdout.replace('"case":"CM_COMPLETE_EXPECTED"', '"case":"CM_COMPLETE_UNANCHORED"')],
      ["exit 0 with a scope that is not FULL", 0, pinned.stdout.replace('"scope":"FULL"', '"scope":"PARTIAL"')],
      ["exit 0 with complete false", 0, pinned.stdout.replace('"complete":true', '"complete":false')],
      ["exit 0 with a manifest that was not admitted", 0, pinned.stdout.replace('"admission":"ADMITTED"', '"admission":"REFUSED"')],
      ["empty output", 0, ""],
    ];
    for (const [name, status, stdout] of refused) {
      assert.deepEqual(readVerifierRun(status, bytes(stdout)), failed, name);
      // Control: a row that reuses the pinned text under exit 0 must have changed it, or it would test nothing.
      if (status === 0 && stdout.length > 0 && stdout !== unanchored.stdout && stdout !== mismatch.stdout && stdout !== fingerprint.stdout && stdout !== fromSums.stdout) assert.notEqual(stdout, pinned.stdout, name);
    }
    assert.deepEqual(readVerifierRun(0, new Uint8Array([...bytes(pinned.stdout.slice(0, -1)), 0xff, 0x0a])), failed, "ill-formed UTF-8");
  });

  test("T-PIN-05 the set's exit code is the profile's EX-2 precedence over the entries' exit codes, the report holds no JSON number and no aggregate verdict, and path containment is decided conservatively", () => {
    const entry = (n: number): PinEntry => ({ line: String(n), identity: ID_A, path: `p${String(n)}/m.json`, root: [`p${String(n)}`], manifest: "m.json" });
    const exitOf = (codes: number[]): string => setReport(codes.map((c, i) => entryReport(entry(i + 1), { exit: c, condition: null, result: null }))).exit;
    assert.equal(exitOf([0, 0, 0]), "0");
    assert.equal(exitOf([0, 3]), "3");
    assert.equal(exitOf([3, 1, 0]), "1");
    assert.equal(exitOf([1, 2]), "2");
    assert.equal(exitOf([2, 66, 1]), "66");
    assert.equal(exitOf([66, 130, 0]), "130");
    assert.equal(exitOf([130, 70, 0]), "70");
    for (const worse of [1, 2, 3, 66, 70, 130]) assert.notEqual(exitOf([0, 0, worse, 0]), "0", `one entry with ${String(worse)} is never success`);
    // The precedence ignores a code it does not list and gives 0 for no code: neither can make a set succeed.
    assert.equal(exitOf([0, 4]), "70");
    assert.equal(exitOf([0, 137, 1]), "70");
    assert.throws(() => setReport([]), /at least one entry/);

    const r = setReport([entryReport(entry(1), { exit: 0, condition: null, result: null }), entryReport(entry(2), { exit: 2, condition: "PINNED_PATH_NOT_CONFIRMED", result: null })]);
    assert.deepEqual(Object.keys(r).sort(), ["entries", "exit", "pins", "reportVersion", "tool", "type"]);
    assert.deepEqual(r.pins, { admission: "ADMITTED", entries: "2", error: null });
    assert.ok(!hasNumber(r) && hasNumber({ a: [{ b: 1 }] }), "no JSON number, with a positive control for the scan");
    assert.doesNotThrow(() => canonicalize(r));
    const text = renderPinsReport(r);
    assert.match(text, /^Pin list: ADMITTED, entries 2\n/);
    assert.match(text, /Entry 2 of 2: p2\/m\.json\nExit: 2 \(PINNED_PATH_NOT_CONFIRMED\)\n/);
    assert.match(text, /Entry exit codes: 0 x1, 2 x1\nExit: 2\n$/);
    assert.ok(!/\bverified\b/i.test(`${canonicalize(r)}${text}`), "no output summarizes a set as verified");

    const stopped = stoppedReport({ code: "PINS_MALFORMED", reason: "PATH", pathReason: "DOT_SEGMENT", line: "3" }, true);
    assert.deepEqual([stopped.exit, stopped.pins.admission, stopped.entries.length], ["2", "REFUSED", 0]);
    assert.match(renderPinsReport(stopped), /^Pin list: REFUSED\nPin list error: PINS_MALFORMED PATH DOT_SEGMENT, line 3\nExit: 2\n$/);
    assert.deepEqual(["BASE_NOT_FOUND", "PINS_NOT_FOUND", "PINS_UNREADABLE"].map((c) => exitForPinsCode(c as "BASE_NOT_FOUND")), [66, 66, 66]);
    assert.deepEqual(["BASE_NOT_DIRECTORY", "PINS_NOT_REGULAR", "PINS_CHANGED_DURING_READ", "PINS_INSIDE_BASE", "PINS_TOO_LARGE", "BOM_NOT_ALLOWED", "INVALID_UTF8", "PINS_MALFORMED", "PINS_TOO_MANY_ENTRIES"].map((c) => exitForPinsCode(c as "PINS_MALFORMED")), [2, 2, 2, 2, 2, 2, 2, 2, 2]);

    const inside: [string, string, "POSIX" | "WINDOWS", boolean][] = [
      ["/srv/base/pins", "/srv/base", "POSIX", true],
      ["/srv/base", "/srv/base", "POSIX", true],
      ["/srv/base/", "/srv/base", "POSIX", true],
      ["/srv/base-2/pins", "/srv/base", "POSIX", false],
      ["/srv/pins", "/srv/base", "POSIX", false],
      ["/srv/Base/pins", "/srv/base", "POSIX", false],
      ["/anything", "/", "POSIX", true],
      ["C:\\work\\base\\pins", "C:\\work\\base", "WINDOWS", true],
      ["c:\\WORK\\Base\\pins", "C:\\work\\base", "WINDOWS", true],
      ["C:/work/base/pins", "C:\\work\\base\\", "WINDOWS", true],
      ["C:\\work\\base2\\pins", "C:\\work\\base", "WINDOWS", false],
      ["D:\\work\\base\\pins", "C:\\work\\base", "WINDOWS", false],
      ["C:\\pins", "C:\\", "WINDOWS", true],
      ["\\\\server\\share\\base\\pins", "\\\\server\\share\\base", "WINDOWS", true],
    ];
    for (const [child, parent, platform, want] of inside) assert.equal(isInsideOrEqual(child, parent, platform), want, `${child} in ${parent}`);

    // Outside by identity: every directory above the list has an identity, and none of them is the base.
    const id = (ino: bigint, dev = 7n): { dev: bigint; ino: bigint } => ({ dev, ino });
    assert.equal(outsideByIdentity(id(10n), [id(11n), id(12n), id(2n)]), true);
    assert.equal(outsideByIdentity(id(10n), [id(11n), id(10n), id(2n)]), false, "an ancestor is the base, whatever its path says");
    assert.equal(outsideByIdentity(id(10n), [id(10n, 8n), id(2n)]), true, "the same file number on another device is another directory");
    assert.equal(outsideByIdentity(id(10n), [id(11n), null, id(2n)]), false, "an ancestor without an identity");
    assert.equal(outsideByIdentity(id(10n), [id(11n), id(0n), id(2n)]), false, "a file number of 0 is no identity");
    assert.equal(outsideByIdentity(null, [id(11n), id(2n)]), false, "a base without an identity");
    assert.equal(outsideByIdentity(id(0n), [id(11n), id(2n)]), false);
    assert.equal(outsideByIdentity(id(10n), []), false, "nothing was examined");
  });
});

describe("T-PIN the shipped command (scripts/evidence-pins.ts)", () => {
  test("T-PIN-06 two packages against their pins: exit 0, each entry carries exactly the verifier's own result, and the human form adds no sentence of its own", () => {
    const { f, ids } = base(["a", "nested/b"]);
    const pins = writePins(f, line(ids["a"]!, "a") + line(ids["nested/b"]!, "nested/b"));
    const { code, r } = report(pins, f.root);
    assert.equal(code, 0);
    assert.deepEqual(rows(r), [`0 - SUCCESS a/${SELF}`, `0 - SUCCESS nested/b/${SELF}`]);
    assert.ok(!hasNumber(r));
    for (const [i, name] of ["a", "nested/b"].entries()) {
      const dir = join(f.root, ...name.split("/"));
      const direct = runCli(["check", "--manifest", join(dir, SELF), "--root", dir, "--expect-manifest", ids[name]!, "--json"]);
      assert.equal(`${canonicalize(r.entries[i]!.result)}\n`, direct.stdout, "byte-identical to the verifier's own output");
      validateResult(r.entries[i]!.result);
      const a = r.entries[i]!.result!["assurance"] as { case: string; doesNotEstablish: string[] };
      assert.equal(a.case, "CM_COMPLETE_EXPECTED");
      for (const n of ["N_AUTHENTICITY", "N_PROVENANCE", "N_FRESHNESS", "N_FACTUAL_VALIDITY", "N_EXPECTATION_SOURCE"]) assert.ok(a.doesNotEstablish.includes(n), n);
    }
    const human = runPins(["check", "--pins", pins, "--base", f.root]);
    assert.equal(human.code, 0);
    const dirA = join(f.root, "a");
    const directHuman = runCli(["check", "--manifest", join(dirA, SELF), "--root", dirA, "--expect-manifest", ids["a"]!]).stdout;
    // The entry is printed by the verifier's own renderer from the parsed result. Every line is the verifier's line; only
    // the two lines of counts list their names in the result's canonical (sorted) order instead of the verifier's.
    const sortedPairs = (l: string): string => `${l.slice(0, l.indexOf(": "))}: ${l.slice(l.indexOf(": ") + 2).split(", ").sort().join(", ")}`;
    const norm = (text: string): string[] => text.split("\n").map((l) => (/^(?:Counts|Exclusions): /.test(l) ? sortedPairs(l) : l));
    const set = norm(human.stdout);
    const direct = norm(directHuman).filter((l) => l !== "");
    assert.ok(direct.length > 15 && direct.some((l) => l.startsWith("Counts: ")) && direct.some((l) => l.startsWith("  - ")));
    const start = set.indexOf(`Entry 1 of 2: a/${SELF}`) + 2;
    assert.deepEqual(set.slice(start, start + direct.length), direct, "the verifier's own lines for the entry");
    const own = set.filter((l) => !direct.includes(l) && !/^(?:Manifest: |$)/.test(l));
    assert.deepEqual(own, ["Pin list: ADMITTED, entries 2", `Entry 1 of 2: a/${SELF}`, "Exit: 0", `Entry 2 of 2: nested/b/${SELF}`, "Exit: 0", "Entry exit codes: 0 x2", "Exit: 0"]);
  });

  test("T-PIN-07 negative controls: a changed file, an undeclared file, a wrong pin and a missing package are each reported on their own entry, and none is ever success", () => {
    const { f, ids } = base(["a", "b", "c", "d"]);
    writeFileSync(join(f.root, "b", "data.txt"), "tampered\n");
    writeFileSync(join(f.root, "c", "notes.txt"), "undeclared\n");
    const wrong = `${ids["d"]!.slice(0, 127)}${ids["d"]!.endsWith("0") ? "1" : "0"}`;
    const pins = writePins(f, line(ids["a"]!, "a") + line(ids["b"]!, "b") + line(ids["c"]!, "c") + line(wrong, "d") + line(ID_A, "absent"));
    const { code, r, run } = report(pins, f.root);
    assert.deepEqual(rows(r), [`0 - SUCCESS a/${SELF}`, `1 - NEGATIVE b/${SELF}`, `1 - NEGATIVE c/${SELF}`, `1 - NEGATIVE d/${SELF}`, `66 - NO_INPUT absent/${SELF}`]);
    assert.equal(code, 66, "EX-2: 66 before 1");
    const findings = (i: number): string[] => (r.entries[i]!.result!["findings"] as { code: string; path: string | null }[]).map((x) => `${x.code}${x.path === null ? "" : ` ${x.path}`}`);
    assert.ok(findings(1).includes("CONTENT_MISMATCH data.txt") || findings(1).includes("SIZE_MISMATCH data.txt"), findings(1).join());
    assert.ok(findings(2).includes("EXTRA_FILE notes.txt"), findings(2).join());
    assert.ok(findings(3).includes("EXPECTATION_MISMATCH"), findings(3).join());
    assert.equal((r.entries[3]!.result!["coverage"] as { scope: string }).scope, "NOT_EVALUATED", "a wrong pin stops that run before any file is read");
    // No expected value appears in any output (the profile's EP-8, kept by this tool): not the wrong pin, not the unused one.
    const human = runPins(["check", "--pins", pins, "--base", f.root]);
    assert.equal(human.code, 66);
    for (const text of [run.stdout, run.stderr, human.stdout, human.stderr]) assert.ok(!text.includes(wrong) && !text.includes(ID_A));
    assert.ok(run.stdout.includes(ids["a"]!) && human.stdout.includes(ids["a"]!), "control: a computed identity does appear, so the scan can find one");
    // Without the missing package the set is negative; with only the intact package it is success (control).
    assert.equal(report(writePins(f, line(ids["a"]!, "a") + line(ids["b"]!, "b"), "two.pins"), f.root).code, 1);
    assert.equal(report(writePins(f, line(ids["a"]!, "a"), "one.pins"), f.root).code, 0);
  });

  test("T-PIN-08 the pin list is kept apart from the material: a list inside the base, a list that is not a regular file, and a missing list or base stop the run before any entry", () => {
    const { f, ids } = base(["a", "b"]);
    const good = line(ids["a"]!, "a");
    const outside = writePins(f, good);
    const stop = (pins: string, baseDir: string): string => {
      const { r } = report(pins, baseDir);
      assert.deepEqual(r.entries, [], "no entry was checked");
      return `${r.exit} ${r.pins.admission} ${r.pins.error!.code}`;
    };
    writeFileSync(join(f.root, "evidence.pins"), good);
    assert.equal(stop(join(f.root, "evidence.pins"), f.root), "2 NOT_READ PINS_INSIDE_BASE");
    mkdirSync(join(f.root, "deep", "er"), { recursive: true });
    writeFileSync(join(f.root, "deep", "er", "evidence.pins"), good);
    assert.equal(stop(join(f.root, "deep", "er", "evidence.pins"), f.root), "2 NOT_READ PINS_INSIDE_BASE");
    // The package's own identity file, used where it lies, is refused the same way.
    writeFileSync(join(f.root, "b", "MANIFEST.wwip.identity.txt"), `${ids["b"]!}  ${SELF}\n`);
    assert.equal(stop(join(f.root, "b", "MANIFEST.wwip.identity.txt"), join(f.root, "b")), "2 NOT_READ PINS_INSIDE_BASE");
    assert.equal(stop(f.out, f.root), "2 NOT_READ PINS_NOT_REGULAR");
    assert.equal(stop(join(f.out, "missing.pins"), f.root), "66 NOT_READ PINS_NOT_FOUND");
    assert.equal(stop(outside, join(f.base, "no-such-base")), "66 NOT_READ BASE_NOT_FOUND");
    assert.equal(stop(outside, join(f.root, "a", "data.txt")), "2 NOT_READ BASE_NOT_DIRECTORY");
    assert.equal(stop(writePins(f, good.replace("\n", "\r\n"), "crlf.pins"), f.root), "2 REFUSED PINS_MALFORMED");
    // A list over the size limit is refused from its size, before it is read as a list (NOT_READ, not REFUSED).
    assert.equal(stop(writePins(f, good.repeat(Math.ceil((PIN_LIMITS.listBytes + 1) / good.length)), "large.pins"), f.root), "2 NOT_READ PINS_TOO_LARGE");
    if (!WINDOWS) {
      symlinkSync(outside, join(f.out, "link.pins"));
      assert.equal(stop(join(f.out, "link.pins"), f.root), "2 NOT_READ PINS_NOT_REGULAR");
    }
    // Usage errors give exit 64 and no report.
    for (const args of [["check", "--pins", outside], ["check", "--pins", outside, "--base", f.root, "--receipt", "x"], []]) {
      const run = runPins(args);
      assert.deepEqual([run.code, run.stdout], [64, ""], args.join(" "));
      assert.match(run.stderr, /^evidence-pins: usage error [A-Z_]+; run 'evidence-pins --help'\n$/);
    }
    assert.equal(report(outside, f.root).code, 0, "control: the same list outside the base is used");
  });

  test("T-PIN-09 the limit of that refusal, stated as a test: a copy of the package's own identity file kept outside the base is used like any other list, and each result says the source is not established", () => {
    const { f, ids } = base(["a"]);
    const copy = writePins(f, `${ids["a"]!}  ${SELF}\n`, "copied-identity.txt");
    const { code, r } = report(copy, join(f.root, "a"));
    assert.equal(code, 0);
    assert.deepEqual(rows(r), [`0 - SUCCESS ${SELF}`]);
    const result = r.entries[0]!.result!;
    assert.ok((result["assurance"] as { doesNotEstablish: string[] }).doesNotEstablish.includes("N_EXPECTATION_SOURCE"));
    assert.ok((result["limitations"] as string[]).includes("EXPECTATION_SOURCE_NOT_AUTHENTICATED"));
    assert.equal(result["authenticity"], "NOT_ESTABLISHED");
  });

  test("T-PIN-10 the package root and the manifest are found by listing each directory under exactly the pinned names: a link or junction on the way, or a name that differs in case, is not checked as the pinned path", () => {
    const { f, ids } = base(["real/pkg"]);
    const id = ids["real/pkg"]!;
    const one = (rel: string, name: string, baseDir = f.root): { code: number | null; row: string } => {
      const { code, r } = report(writePins(f, `${id}  ${rel}\n`, name), baseDir);
      return { code, row: rows(r)[0]! };
    };
    assert.deepEqual(one(`real/pkg/${SELF}`, "direct.pins"), { code: 0, row: `0 - SUCCESS real/pkg/${SELF}` }, "control: the package by its own path");

    // A directory link (a junction on Windows) on the way to the root.
    symlinkSync(join(f.root, "real"), join(f.root, "alias"), WINDOWS ? "junction" : undefined);
    assert.deepEqual(one(`alias/pkg/${SELF}`, "link.pins"), { code: 2, row: `2 PINNED_PATH_NOT_CONFIRMED - alias/pkg/${SELF}` });
    // A base that is itself reached through a link is the operator's own argument and is resolved (control).
    assert.equal(one(`pkg/${SELF}`, "under-alias.pins", join(f.root, "alias")).code, 0);

    // Names that differ only in case: a directory on the way, and the manifest's own file name. Where the file system
    // resolves them they are refused; where it does not, they do not exist. Neither is ever a pass.
    const directory = one(`REAL/pkg/${SELF}`, "case-directory.pins");
    const manifest = one("real/pkg/manifest.wwip.json", "case-manifest.pins");
    if (WINDOWS) {
      assert.deepEqual(directory, { code: 2, row: `2 PINNED_PATH_NOT_CONFIRMED - REAL/pkg/${SELF}` });
      assert.deepEqual(manifest, { code: 2, row: "2 PINNED_PATH_NOT_CONFIRMED - real/pkg/manifest.wwip.json" });
    } else if (process.platform === "linux") {
      assert.deepEqual(directory, { code: 66, row: `66 - NO_INPUT REAL/pkg/${SELF}` });
      assert.deepEqual(manifest, { code: 66, row: "66 - NO_INPUT real/pkg/manifest.wwip.json" });
    }
    assert.ok(directory.code !== 0 && manifest.code !== 0);

    // What the tool leaves to the verifier, which reports it with a result of its own: a root that is a file, and
    // (where an unprivileged process can make one) a manifest that is a link.
    writeFileSync(join(f.root, "plain"), "a file where a directory is pinned\n");
    const file = one(`plain/${SELF}`, "file.pins");
    assert.ok(file.code !== 0 && /^(?:2|66) - (?:REFUSED|NO_INPUT) plain\//.test(file.row), file.row);
    if (!WINDOWS) {
      mkdirSync(join(f.root, "linked"));
      writeFileSync(join(f.root, "linked", "data.txt"), "content of real/pkg\n");
      symlinkSync(join(f.root, "real", "pkg", SELF), join(f.root, "linked", SELF));
      assert.deepEqual(one(`linked/${SELF}`, "manifest-link.pins"), { code: 2, row: `2 - REFUSED linked/${SELF}` });
    }
  });

  test("T-PIN-11 help and version state the designation and exit 0 with nothing on standard error; the help names what a match does not establish", () => {
    const help = runPins(["--help"]);
    const version = runPins(["--version"]);
    assert.deepEqual([help.code, version.code, help.stderr, version.stderr], [0, 0, "", ""]);
    for (const text of [help.stdout, version.stdout]) assert.match(text, /Experimental, pre-release and unaudited/);
    assert.match(help.stdout, /evidence-pins check --pins <file> --base <dir> \[--json\]/);
    assert.match(help.stdout, /There is no single verified value\./);
    assert.match(help.stdout, /never who wrote\nthe pin list or the packages \(authenticity\), provenance, freshness or factual validity/);
    assert.match(version.stdout, /^evidence-pins 0\.1\.0 \(pinned-set check over the WWIP 0\.1 offline verifier\)\n/);
    assert.equal(readFileSync(PINS_CLI, "utf8").includes("\r"), false);
  });

  test("T-PIN-12 an interrupt request starts no further entry: the entries after it are NOT_RUN and the exit code is 130, whether the request reaches this tool alone or the verifier in flight as well", { skip: process.platform !== "linux" && "signals are delivered this way on Linux only (Windows terminates the process instead)" }, async () => {
    const names = Array.from({ length: 300 }, (_, i) => `p${String(i)}`);
    const { f, ids } = base(names);
    const pins = writePins(f, names.map((n) => line(ids[n]!, n)).join(""));
    /** Run the set and send SIGINT after `delay` ms: to the tool alone, or to its whole process group. */
    const interrupted = async (delay: number, group: boolean): Promise<{ code: number | null; stdout: string }> => {
      const child = spawn(process.execPath, [PINS_CLI, "check", "--pins", pins, "--base", f.root, "--json"], { stdio: ["ignore", "pipe", "ignore"], detached: group });
      let stdout = "";
      child.stdout.on("data", (c: Buffer) => (stdout += c.toString("utf8")));
      const timer = setTimeout(() => {
        if (group) process.kill(-child.pid!, "SIGINT");
        else child.kill("SIGINT");
      }, delay);
      const code = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
      clearTimeout(timer);
      return { code, stdout };
    };
    for (const group of [false, true]) {
      // A request that arrives before the tool has installed its handlers ends it without a report and without an exit
      // code. That says nothing about the tool, so such a run is repeated once with a longer delay.
      let run = await interrupted(2500, group);
      if (run.code === null) run = await interrupted(7000, group);
      assert.equal(run.code, 130, `group ${String(group)}`);
      const r = JSON.parse(run.stdout) as PinsReport;
      assert.equal(r.exit, "130");
      const first = r.entries.findIndex((e) => e.condition === "NOT_RUN");
      assert.ok(first >= 0, "at least one entry did not run");
      assert.ok(r.entries.slice(first).every((e) => e.exit === "130" && e.condition === "NOT_RUN" && e.result === null), "no entry starts after the request");
      // Every entry before it carries the verifier's own result. Only the last of them can have been in flight: it is
      // complete (exit 0) or, when the request reached the verifier too, the verifier's own INTERRUPTED result.
      const ran = r.entries.slice(0, first);
      assert.ok(ran.every((e) => e.condition === null && e.result !== null));
      assert.ok(ran.slice(0, -1).every((e) => e.exit === "0"));
      const last = ran[ran.length - 1];
      if (last !== undefined) assert.ok(last.exit === "0" || (group && last.exit === "130" && last.result!["outcome"] === "INTERRUPTED"), `the entry in flight: exit ${last.exit}`);
    }

    // The case a group request hits only by chance, made deterministic: a verifier that the request ends before it can
    // report (it was still starting up). In a test build the verifier is a script that sends the request to the tool and
    // is then ended by the same signal. That entry was interrupted, not failed: it is NOT_RUN and the set exits 130.
    // Control: a verifier that ends that way when no request reached the tool has failed.
    const tool = readFileSync(PINS_CLI, "utf8");
    const two = base(["a", "b"]);
    const list = writePins(two.f, line(two.ids["a"]!, "a") + line(two.ids["b"]!, "b"));
    const built = (verifier: string): { code: number | null; r: PinsReport } => {
      const b = testBuild([], { "scripts/evidence-pins.ts": tool, "scripts/evidence-verify.ts": verifier });
      try {
        const run = spawnSync(process.execPath, [join(b.dir, "scripts", "evidence-pins.ts"), "check", "--pins", list, "--base", two.f.root, "--json"], { encoding: "utf8", timeout: 60000 });
        return { code: run.status, r: JSON.parse(String(run.stdout)) as PinsReport };
      } finally {
        b.cleanup();
      }
    };
    const requested = built('process.kill(process.ppid, "SIGINT");\nsetTimeout(() => process.kill(process.pid, "SIGINT"), 300);\n');
    assert.deepEqual([requested.code, requested.r.exit, rows(requested.r)], [130, "130", [`130 NOT_RUN - a/${SELF}`, `130 NOT_RUN - b/${SELF}`]]);
    const alone = built('process.kill(process.pid, "SIGINT");\n');
    assert.deepEqual([alone.code, alone.r.exit, rows(alone.r)], [70, "70", [`70 VERIFIER_FAILED - a/${SELF}`, `70 VERIFIER_FAILED - b/${SELF}`]]);
  });

  test("T-PIN-13 in test builds: with the comparison of path text disabled, a pin list inside the base is still refused by the identity of the directories above it; a list whose opened file is not the inspected file is refused; and a verifier whose output is valid JSON but not its canonical text is not taken", () => {
    const { f, ids } = base(["a"]);
    const good = line(ids["a"]!, "a");
    writeFileSync(join(f.root, "evidence.pins"), good);
    const outside = writePins(f, good);
    const tool = readFileSync(PINS_CLI, "utf8");
    const runBuilt = (dir: string, pins: string): PinsReport => {
      const r = spawnSync(process.execPath, [join(dir, "scripts", "evidence-pins.ts"), "check", "--pins", pins, "--base", f.root, "--json"], { encoding: "utf8", timeout: 120000 });
      return JSON.parse(String(r.stdout)) as PinsReport;
    };

    const noText = testBuild([{ file: "packages/evidence-integrity/src/core/pins.ts", from: "return c === p || c.startsWith(", to: "return false && c.startsWith(" }], { "scripts/evidence-pins.ts": tool });
    try {
      const inside = runBuilt(noText.dir, join(f.root, "evidence.pins"));
      assert.deepEqual([inside.exit, inside.pins.error?.code, inside.entries.length], ["2", "PINS_INSIDE_BASE", 0]);
      assert.equal(runBuilt(noText.dir, outside).exit, "0", "control: the same build still uses a list outside the base");
    } finally {
      noText.cleanup();
    }

    // A build that inspects another file than the one it then opens: what a replacement between the two steps looks like.
    const swapped = testBuild([], { "scripts/evidence-pins.ts": tool.replace("before = lstatSync(path, { bigint: true });", "before = lstatSync(VERIFIER_CLI, { bigint: true });") });
    try {
      assert.notEqual(readFileSync(join(swapped.dir, "scripts", "evidence-pins.ts"), "utf8"), tool, "control: the replacement was applied");
      const r = runBuilt(swapped.dir, outside);
      assert.deepEqual([r.exit, r.pins.admission, r.pins.error?.code, r.entries.length], ["2", "NOT_READ", "PINS_CHANGED_DURING_READ", 0]);
    } finally {
      swapped.cleanup();
    }

    const otherOrder = testBuild([{ file: "scripts/evidence-verify.ts", from: "const text = inv.json ? serialize(object) :", to: "const text = inv.json ? JSON.stringify(object) + String.fromCharCode(10) :" }], { "scripts/evidence-pins.ts": tool });
    try {
      const dir = join(f.root, "a");
      const direct = runBuild(otherOrder.cli, ["check", "--manifest", join(dir, SELF), "--root", dir, "--expect-manifest", ids["a"]!, "--json"]);
      assert.equal(direct.code, 0, direct.stderr);
      const parsed = JSON.parse(direct.stdout) as Record<string, unknown>;
      assert.notEqual(direct.stdout, `${canonicalize(parsed)}\n`, "control: this build writes valid JSON in another member order");
      assert.equal(readVerifierRun(0, utf8(direct.stdout)).exit, 0, "control: the pure cross-check alone would take it");
      const r = runBuilt(otherOrder.dir, outside);
      assert.deepEqual(rows(r), [`70 VERIFIER_FAILED - a/${SELF}`]);
      assert.equal(r.exit, "70");
    } finally {
      otherOrder.cleanup();
    }
  });
});
