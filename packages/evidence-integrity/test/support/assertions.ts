/**
 * Shared assertions of the WWIP test suites (L6).
 */

import assert from "node:assert/strict";
import type { ResultObject } from "../../src/core/objects.ts";
import { validateResult } from "./schema.ts";

/** Counts must equal the statuses and findings of the same result (CT-2 to CT-5). */
export function assertCountInvariants(r: ResultObject): void {
  validateResult(JSON.parse(JSON.stringify(r)));
  const c = r.coverage;
  if (c === null || c.counts === null) return;
  const n = (k: string): bigint => BigInt(c.counts![k]!);
  const statuses = ["matched", "contentMismatch", "compatibilityMismatch", "sizeMismatch", "missing", "notRegular", "unreadable", "refusedByLimit", "changedDuringVerification", "notChecked"];
  assert.equal(statuses.reduce((s, k) => s + n(k), 0n), n("declared"), "CT-2");
  assert.equal(BigInt(r.files!.length), n("declared"));
  const e = c.exclusions!;
  const en = (k: string): bigint => BigInt(e[k]!);
  assert.equal(["present", "absent", "notRegular", "contentDiffers", "unreadable", "notChecked"].reduce((s, k) => s + en(k), 0n), en("declared"), "CT-3");
  for (const [k, code] of [["extraFiles", "EXTRA_FILE"], ["extraNonRegular", "EXTRA_NON_REGULAR"], ["emptyDirectories", "EMPTY_DIRECTORY"], ["unreadableDirectories", "SCOPE_DIRECTORY_UNREADABLE"], ["aliased", "ALIASED_PHYSICAL_FILE"], ["hardLinked", "HARD_LINK_PRESENT"]] as const) {
    assert.equal(n(k), BigInt(r.findings.filter((f) => f.code === code).length), `CT-4 ${k}`);
  }
  assert.equal(c.complete, c.scope === "FULL" && r.outcome === "SUCCESS", "LC-7");
}
