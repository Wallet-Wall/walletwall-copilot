/**
 * The requirement-to-test register (traceability.tsv) is complete in both directions: every registered test exists in
 * the suites, every test id used in the suites is registered, every requirement it names is a clause or section of the
 * profile, and every clause of the profile is traced by a test or listed below as checked by review only.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ROOT } from "./support/harness.ts";

const TEST_DIR = join(ROOT, "packages/evidence-integrity/test");
const register = readFileSync(join(TEST_DIR, "traceability.tsv"), "utf8").trim().split("\n").slice(1).map((l) => l.split("\t"));
const sources = (dir: string): string => readdirSync(dir).filter((f) => f.endsWith(".test.ts")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
const SUITES = sources(TEST_DIR);
const MANUAL = sources(join(TEST_DIR, "manual"));
const PROFILE = readFileSync(join(ROOT, "spec/INTEGRITY_PROFILE.md"), "utf8");

/** Clauses whose content is informative, disclosed or procedural: checked by review of the profile, not by a test. */
const REVIEW_ONLY = ["A-5", "A-6", "TM-2", "TM-3", "ID-7", "ID-11", "PL-1", "RE-7", "I-4"].sort();

describe("traceability register", () => {
  test("every registered test exists in the suites (manual tests in test/manual/)", () => {
    for (const [id, , , , platform] of register) {
      const home = platform === "MANUAL" ? MANUAL : SUITES;
      assert.ok(home.includes(`${id!} `) || home.includes(`"${id!}"`), `${id!} is registered but not implemented`);
    }
  });
  test("every test id used in the suites is registered", () => {
    const ids = new Set(register.map((r) => r[0]!));
    for (const m of `${SUITES}\n${MANUAL}`.matchAll(/\bT-[A-Z0-9]+-\d{2}\b/g)) assert.ok(ids.has(m[0]), `${m[0]} is used but not registered`);
  });
  test("every requirement the register names is a clause or section of the profile", () => {
    const clauses = new Set([...PROFILE.matchAll(/\*\*((?:[A-Z]+|A-ORDER|A-PTR)-\d{1,2})\b/g)].map((m) => m[1]!));
    for (const m of PROFILE.matchAll(/^\| (I-\d{1,2}) \|/gm)) clauses.add(m[1]!);
    const sections = new Set([...PROFILE.matchAll(/^#{2,3} (\d+(?:\.\d+)?)\.?\s/gm)].map((m) => m[1]!));
    for (const [id, , , , , reqs] of register) {
      for (const r of reqs!.split(",")) {
        if (r === "-") continue;
        const base = r.replace(/-(?:classes|V0-V5|findings|values|file-statuses|fingerprint-statuses|exclusion-statuses|limitations)$/, "");
        assert.ok(clauses.has(r) || sections.has(base), `${id!}: ${r} is neither a clause nor a section`);
      }
    }
  });
  test("every clause of the profile is traced by a test or listed as checked by review only", () => {
    const traced = new Set(register.flatMap((r) => r[5]!.split(",")));
    const defined = [...PROFILE.matchAll(/\*\*((?:[A-Z]+|A-ORDER|A-PTR)-\d{1,2})\b/g)].map((m) => m[1]!);
    for (const m of PROFILE.matchAll(/^\| (I-\d{1,2}) \|/gm)) defined.push(m[1]!);
    const untraced = [...new Set(defined)].filter((c) => !traced.has(c)).sort();
    assert.deepEqual(untraced, REVIEW_ONLY);
  });
});
