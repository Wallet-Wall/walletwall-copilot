/**
 * Expectations (T-EXP, pure parts), outcomes (T-OUT), assurance selection (T-AS) and the per-object assurance of
 * receipts (T-RAS, the receipt-assurance ruling: aggregate statements only in default receipts, AS-8).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { admitArgumentValue, admitSumsBytes, lastComponent } from "../src/core/expectation.ts";
import { buildReceipt, type ResultObject } from "../src/core/objects.ts";
import { assuranceCase, limitationsFor, outcomeOf, selectAssurance, type AssuranceInput } from "../src/core/outcome.ts";
import { CASES, DOES_NOT_ESTABLISH, ESTABLISHES, FINDINGS, SEVERITIES, type FindingCode, type Severity } from "../src/core/vocabulary.ts";

const D = "c".repeat(128);
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const sums = (s: string, arg = "a.txt", platform: "POSIX" | "WINDOWS" = "POSIX"): ReturnType<typeof admitSumsBytes> => admitSumsBytes(enc(s), arg, platform);
const reason = (r: ReturnType<typeof admitSumsBytes>): string | null => (r.ok ? "OK" : r.error.reason ?? r.error.code);

describe("T-EXP expectations (section 13)", () => {
  test("T-EXP-03 a 64-character value, the length of a SHA-256 digest: EXPECTATION_MALFORMED, DIGEST_LENGTH; never tried as SHA-256", () => {
    assert.deepEqual(admitArgumentValue("d".repeat(64)), { ok: false, error: { class: "E3", code: "EXPECTATION_MALFORMED", reason: "DIGEST_LENGTH" } });
  });
  test("T-EXP-04 128 characters with upper-case or non-hex characters: DIGEST_CHARACTER", () => {
    for (const v of ["A".repeat(128), `${"a".repeat(127)}z`, `${"a".repeat(127)} `]) assert.equal(reason(admitArgumentValue(v)), "DIGEST_CHARACTER");
  });
  test("T-EXP-06 sums files with two lines, no final LF, CRLF, an escaped name, a 127-character digest, a bad separator, an empty name, a non-ASCII name", () => {
    assert.equal(reason(sums(`${D}  a.txt\n${D}  a.txt\n`)), "LINE_COUNT");
    assert.equal(reason(sums(`${D}  a.txt`)), "LINE_COUNT");
    assert.equal(reason(sums(`${D}  a.txt\r\n`)), "CARRIAGE_RETURN");
    assert.equal(reason(sums(`\\${D}  a.txt\n`)), "ESCAPED_NAME");
    assert.equal(reason(sums(`${D.slice(1)}  a.txt\n`)), "DIGEST_LENGTH");
    assert.equal(reason(sums(`${D}\ta.txt\n`)), "DIGEST_LENGTH");
    assert.equal(reason(sums(`${D}  a.txt\n`.replace("c", "C"))), "DIGEST_CHARACTER");
    assert.equal(reason(sums(`${D} +a.txt\n`)), "SEPARATOR");
    assert.equal(reason(sums(`${D}  \n`)), "NAME_EMPTY");
    assert.equal(reason(sums(`${D}  a${String.fromCodePoint(0xe9)}\n`)), "NAME_CHARACTER");
  });
  test("T-EXP-07 a sums file with several defects: the first reason in EP-4 order", () => {
    assert.equal(reason(sums(`\\${D.slice(1)}  \r\n`)), "CARRIAGE_RETURN");
    assert.equal(reason(sums(`\\${D.slice(2)}  \n`)), "ESCAPED_NAME");
    assert.equal(reason(sums(`${D.slice(1)}X  \n`)), "DIGEST_CHARACTER");
  });
  test("T-EXP-08 a name whose last component differs from the argument's: EXPECTATION_NAME_MISMATCH", () => {
    assert.deepEqual(sums(`${D}  b.txt\n`, "dir/a.txt"), { ok: false, error: { class: "E4", code: "EXPECTATION_NAME_MISMATCH", reason: null } });
  });
  test("T-EXP-09 names with a directory prefix (dir/file, ./file) are accepted; Windows arguments split at backslashes", () => {
    assert.equal(reason(sums(`${D}  dir/a.txt\n`)), "OK");
    assert.equal(reason(sums(`${D}  ./a.txt\n`, "/x/a.txt")), "OK");
    assert.equal(reason(sums(`${D} *a.txt\n`, "C:\\x\\a.txt", "WINDOWS")), "OK");
    assert.equal(lastComponent("C:\\x\\a.txt", "POSIX"), "C:\\x\\a.txt");
  });
  test("T-EXP-15 limitations with and without an expectation", () => {
    assert.ok(limitationsFor("ARGUMENT", false).includes("EXPECTATION_SOURCE_NOT_AUTHENTICATED"));
    assert.ok(!limitationsFor("ARGUMENT", false).includes("NO_EXTERNAL_COMMITMENT"));
    assert.ok(limitationsFor("NONE", false).includes("NO_EXTERNAL_COMMITMENT"));
    assert.ok(!limitationsFor("NONE", false).includes("EXPECTATION_SOURCE_NOT_AUTHENTICATED"));
  });
});

/** One finding code of each severity, for building severity sets. */
const CODE_OF: Record<Severity, FindingCode> = Object.fromEntries(SEVERITIES.map((s) => [s, FINDINGS.find(([, sev]) => sev === s)![0]])) as Record<Severity, FindingCode>;

describe("T-OUT outcome (LC-6)", () => {
  test("T-OUT-01 the outcome over every subset of the seven severities", () => {
    const expected = (set: Severity[]): string => {
      for (const s of SEVERITIES) if (set.includes(s)) return ({ INTERRUPTION: "INTERRUPTED", INPUT_UNAVAILABLE: "NO_INPUT", REFUSAL: "REFUSED", INVALIDATING: "INDETERMINATE", DEFINITIVE: "NEGATIVE", INDETERMINATE: "INDETERMINATE", NOTICE: "SUCCESS" } as const)[s];
      return "SUCCESS";
    };
    for (let mask = 0; mask < 1 << SEVERITIES.length; mask++) {
      const set = SEVERITIES.filter((_, i) => (mask & (1 << i)) !== 0);
      assert.equal(outcomeOf(set.map((s) => CODE_OF[s])), expected(set), set.join(","));
    }
  });
  test("T-OUT-02 INVALIDATING with DEFINITIVE gives INDETERMINATE", () => assert.equal(outcomeOf(["SCOPE_ROOT_CHANGED", "CONTENT_MISMATCH"]), "INDETERMINATE"));
  test("T-OUT-03 DEFINITIVE with INDETERMINATE gives NEGATIVE", () => assert.equal(outcomeOf(["UNREADABLE", "MISSING"]), "NEGATIVE"));
  test("T-OUT-04 only NOTICE findings give SUCCESS", () => assert.equal(outcomeOf(["EMPTY_DIRECTORY", "HARD_LINK_PRESENT", "EXCLUDED_SELF"]), "SUCCESS"));
});

/** Every combination of the assurance inputs that a run can produce (for property tests). */
function* inputs(): Generator<AssuranceInput> {
  for (const outcome of ["SUCCESS", "NEGATIVE", "INDETERMINATE", "REFUSED", "NO_INPUT", "INTERRUPTED"] as const) {
    for (const source of ["NONE", "ARGUMENT", "SUMS_FILE"] as const) {
      for (const comparison of ["MATCH", "MISMATCH", "NOT_COMPARED"] as const) {
        if (source === "NONE" && comparison !== "NOT_COMPARED") continue;
        for (const fingerprintStatus of ["MATCH", "MISMATCH", "NOT_COMPARED", "MISSING", "UNREADABLE", "REFUSED", "CHANGED_DURING_VERIFICATION", "NOT_EVALUATED", "NOT_CHECKED"] as const) {
          yield { operation: "FINGERPRINT", outcome, codes: [], source, comparison, fingerprintStatus, scope: null, complete: false, manifestAdmitted: false, declaresSidecars: false, listsFiles: false };
        }
        for (const scope of ["NOT_EVALUATED", "PARTIAL", "FULL"] as const) {
          for (const manifestAdmitted of [true, false]) {
            for (const listsFiles of [true, false]) {
              for (const codes of [[], ["UNREADABLE"], ["EXPECTATION_MISMATCH"], ["SCOPE_ROOT_CHANGED"], ["ABORTED"]] as FindingCode[][]) {
                yield { operation: "CHECK_MANIFEST", outcome, codes, source, comparison, fingerprintStatus: null, scope, complete: scope === "FULL" && outcome === "SUCCESS", manifestAdmitted, declaresSidecars: listsFiles, listsFiles };
              }
            }
          }
        }
      }
    }
  }
}

describe("T-AS assurance (AS-1 to AS-8)", () => {
  test("T-AS-01 exactly one assurance case for every result, and it belongs to the operation", () => {
    for (const a of inputs()) {
      const c = assuranceCase(a);
      assert.ok(CASES.includes(c));
      assert.equal(c.startsWith("FP_"), a.operation === "FINGERPRINT");
    }
  });
  test("T-AS-02 each case and each conditional addition to establishes", () => {
    const base = { operation: "CHECK_MANIFEST", codes: [], fingerprintStatus: null, declaresSidecars: false } as const;
    const sel = (o: Partial<AssuranceInput>): readonly string[] => selectAssurance({ ...base, outcome: "SUCCESS", source: "NONE", comparison: "NOT_COMPARED", scope: "FULL", complete: true, manifestAdmitted: true, listsFiles: true, ...o }).establishes;
    assert.deepEqual(sel({}), ["E_MANIFEST_IDENTITY", "E_SCOPE_MATCHES_MANIFEST"]);
    assert.deepEqual(sel({ source: "ARGUMENT", comparison: "MATCH" }), ["E_MANIFEST_IDENTITY", "E_MANIFEST_MATCHES_EXPECTED", "E_SCOPE_MATCHES_MANIFEST"]);
    assert.deepEqual(sel({ outcome: "NEGATIVE", complete: false, codes: ["EXPECTATION_MISMATCH"], source: "ARGUMENT", comparison: "MISMATCH", scope: "NOT_EVALUATED", listsFiles: false }), ["E_MANIFEST_IDENTITY", "E_MANIFEST_DIFFERS_FROM_EXPECTED"]);
    assert.deepEqual(sel({ outcome: "NEGATIVE", complete: false, codes: ["MISSING"], source: "SUMS_FILE", comparison: "MATCH" }), ["E_MANIFEST_IDENTITY", "E_MANIFEST_MATCHES_EXPECTED", "E_FILE_COUNTS", "E_FILE_STATUSES", "E_DISCREPANCY"]);
    assert.deepEqual(sel({ outcome: "INDETERMINATE", complete: false, codes: ["SCOPE_ROOT_CHANGED"], scope: "NOT_EVALUATED", listsFiles: false }), ["E_MANIFEST_IDENTITY"]);
    assert.deepEqual(sel({ outcome: "INDETERMINATE", complete: false, codes: ["UNREADABLE"], scope: "PARTIAL" }), ["E_MANIFEST_IDENTITY", "E_FILE_COUNTS", "E_FILE_STATUSES"]);
    assert.deepEqual(sel({ outcome: "REFUSED", complete: false, scope: "NOT_EVALUATED", manifestAdmitted: false, listsFiles: false }), ["E_STOPPED"]);
    assert.deepEqual(sel({ outcome: "REFUSED", complete: false, scope: "NOT_EVALUATED", source: "ARGUMENT", comparison: "MATCH", listsFiles: false }), ["E_MANIFEST_IDENTITY", "E_MANIFEST_MATCHES_EXPECTED", "E_STOPPED"]);
    assert.deepEqual(sel({ outcome: "INTERRUPTED", complete: false, codes: ["ABORTED"], scope: "PARTIAL" }), ["E_MANIFEST_IDENTITY", "E_FILE_COUNTS", "E_FILE_STATUSES", "E_INTERRUPTED"]);
    const fp = (fingerprintStatus: AssuranceInput["fingerprintStatus"], outcome: AssuranceInput["outcome"] = "SUCCESS"): readonly string[] => selectAssurance({ ...base, operation: "FINGERPRINT", outcome, source: "NONE", comparison: "NOT_COMPARED", fingerprintStatus, scope: null, complete: false, manifestAdmitted: false, listsFiles: false }).establishes;
    assert.deepEqual(fp("MATCH"), ["E_DIGEST", "E_FILE_MATCHES_EXPECTED"]);
    assert.deepEqual(fp("MISMATCH", "NEGATIVE"), ["E_DIGEST", "E_FILE_DIFFERS_FROM_EXPECTED"]);
    assert.deepEqual(fp("NOT_COMPARED"), ["E_DIGEST"]);
    assert.deepEqual(fp("MISSING", "NO_INPUT"), ["E_NO_DIGEST"]);
    assert.deepEqual(fp("NOT_EVALUATED", "INTERRUPTED"), ["E_INTERRUPTED"]);
  });
  test("T-AS-03 the base set and each addition condition of doesNotEstablish", () => {
    const baseSet = ["N_AUTHENTICITY", "N_PROVENANCE", "N_FRESHNESS", "N_FACTUAL_VALIDITY", "N_CERTIFICATION", "N_TIME"];
    for (const a of inputs()) {
      const not = selectAssurance(a).doesNotEstablish;
      for (const b of baseSet) assert.ok(not.includes(b as never));
      const cm = a.operation === "CHECK_MANIFEST";
      const evaluated = cm && a.scope !== "NOT_EVALUATED";
      const digest = !cm && ["MATCH", "MISMATCH", "NOT_COMPARED"].includes(a.fingerprintStatus!);
      const c = assuranceCase(a);
      assert.equal(not.includes("N_EXPECTATION_SOURCE"), a.source !== "NONE");
      assert.equal(not.includes("N_MANIFEST_ANCHOR"), cm && a.source === "NONE" && a.manifestAdmitted);
      assert.equal(not.includes("N_NOTHING_COMPARED"), c === "FP_DIGEST_ONLY");
      assert.equal(not.includes("N_OUTSIDE_SCOPE"), evaluated);
      assert.equal(not.includes("N_SIDECAR_CONTENT"), evaluated && a.declaresSidecars);
      assert.equal(not.includes("N_METADATA"), cm ? evaluated : digest);
      assert.equal(not.includes("N_LATER_STATE"), cm ? evaluated : digest);
      assert.equal(not.includes("N_MISMATCH_CAUSE"), ["FP_MISMATCH", "CM_MANIFEST_MISMATCH", "CM_DISCREPANCY"].includes(c));
      assert.equal(not.includes("N_UNRESOLVED"), cm && a.codes.some((x) => ["UNREADABLE", "SCOPE_ROOT_CHANGED", "ABORTED"].includes(x)));
      assert.equal(not.includes("N_INPUT_CONTENT"), cm ? !evaluated : !digest);
    }
  });
  test("T-AS-06 FP_DIGEST_ONLY and CM_COMPLETE_UNANCHORED never claim a match and say what was not compared or anchored", () => {
    const fp = selectAssurance({ operation: "FINGERPRINT", outcome: "SUCCESS", codes: [], source: "NONE", comparison: "NOT_COMPARED", fingerprintStatus: "NOT_COMPARED", scope: null, complete: false, manifestAdmitted: false, declaresSidecars: false, listsFiles: false });
    assert.ok(!fp.establishes.includes("E_FILE_MATCHES_EXPECTED") && fp.doesNotEstablish.includes("N_NOTHING_COMPARED"));
    const cm = selectAssurance({ operation: "CHECK_MANIFEST", outcome: "SUCCESS", codes: [], source: "NONE", comparison: "NOT_COMPARED", fingerprintStatus: null, scope: "FULL", complete: true, manifestAdmitted: true, declaresSidecars: false, listsFiles: true });
    assert.equal(cm.case, "CM_COMPLETE_UNANCHORED");
    assert.ok(!cm.establishes.includes("E_MANIFEST_MATCHES_EXPECTED") && cm.doesNotEstablish.includes("N_MANIFEST_ANCHOR"));
  });
  test("T-AS-08 both lists follow registry order with no repetition, for every input", () => {
    const eOrder = ESTABLISHES.map(([id]) => id as string);
    const nOrder = DOES_NOT_ESTABLISH.map(([id]) => id as string);
    for (const a of inputs()) {
      const s = selectAssurance(a);
      assert.deepEqual([...s.establishes], eOrder.filter((id) => s.establishes.includes(id as never)));
      assert.deepEqual([...s.doesNotEstablish], nOrder.filter((id) => s.doesNotEstablish.includes(id as never)));
    }
  });
});

describe("T-RAS receipt assurance: statements stay true when findings and per-file statuses are omitted (AS-8)", () => {
  const PER_FILE_WORDS = /\bfiles list\b|\blisted\b|\bfinding/i;
  test("T-RAS-01 every aggregate statement refers to nothing a default receipt lacks; only E_FILE_STATUSES is per-file", () => {
    for (const [id, perFile, text] of ESTABLISHES) {
      assert.equal(PER_FILE_WORDS.test(text), perFile, `${id}`);
      assert.equal(perFile, id === "E_FILE_STATUSES");
    }
    for (const [id, text] of DOES_NOT_ESTABLISH) assert.ok(!PER_FILE_WORDS.test(text), id);
  });
  test("T-RAS-02 for every eligible case, a default receipt has its result's assurance minus E_FILE_STATUSES, and an opt-in receipt exactly its result's", () => {
    let eligible = 0;
    for (const a of inputs()) {
      const eligibleRun = ["SUCCESS", "NEGATIVE", "INDETERMINATE"].includes(a.outcome) && (a.operation === "FINGERPRINT" ? ["MATCH", "MISMATCH", "NOT_COMPARED"].includes(a.fingerprintStatus!) : a.manifestAdmitted);
      if (!eligibleRun) continue;
      const resultLists = a.operation === "CHECK_MANIFEST" && a.scope !== "NOT_EVALUATED";
      const result = selectAssurance({ ...a, listsFiles: resultLists });
      const optIn = selectAssurance({ ...a, listsFiles: resultLists });
      const plain = selectAssurance({ ...a, listsFiles: false });
      eligible++;
      assert.deepEqual(optIn, result);
      assert.deepEqual(plain.establishes, result.establishes.filter((id) => id !== "E_FILE_STATUSES"));
      assert.deepEqual(plain.doesNotEstablish, result.doesNotEstablish);
      for (const id of plain.establishes) assert.ok(!["E_NO_DIGEST", "E_STOPPED", "E_INTERRUPTED", "E_FILE_STATUSES"].includes(id), `${id} in a default receipt`);
    }
    assert.ok(eligible > 100);
  });
  test("T-RAS-03 buildReceipt selects assurance for the receipt object itself (files OMITTED or listed)", () => {
    const result = {
      operation: "CHECK_MANIFEST", outcome: "NEGATIVE", findings: [{ code: "MISSING", severity: "DEFINITIVE", path: "a", reason: null, role: null }],
      expectation: { source: "NONE", comparison: "NOT_COMPARED", error: null }, manifest: { admission: "ADMITTED", error: null, identity: { digestAlgorithm: "SHA-512", canonicalization: "RFC8785", domain: "walletwall.integrity/0.1/manifest", digest: D } },
      fingerprint: null, coverage: { scope: "FULL", complete: false, counts: {}, exclusions: {} }, files: [{ path: "a", status: "MISSING", reason: null, content: "NOT_EVALUATED", compatibility: "NOT_DECLARED" }],
      verifier: { name: "x-y-z", version: "1", reportedBuild: null }, limits: {}, authenticity: "NOT_ESTABLISHED", limitations: [], receipt: { status: "NOT_ELIGIBLE", identity: null },
    } as unknown as ResultObject;
    const r1 = buildReceipt(result, { files: false, checkedAt: null, declaresSidecars: false });
    const r2 = buildReceipt(result, { files: true, checkedAt: "2026-12-05T00:00:00Z", declaresSidecars: false });
    assert.equal(r1.files, "OMITTED");
    assert.ok(!r1.assurance.establishes.includes("E_FILE_STATUSES"));
    assert.ok(r2.assurance.establishes.includes("E_FILE_STATUSES"));
    assert.ok(r2.limitations.includes("TIME_NOT_AUTHENTICATED") && !r1.limitations.includes("TIME_NOT_AUTHENTICATED"));
    assert.ok(!("findings" in r1) && !("receipt" in r1));
  });
});
