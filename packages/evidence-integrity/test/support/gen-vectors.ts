/**
 * Generates conformance/wwip-vectors-0.1.json from the hand-written cases (vector-cases.ts) (L6 tooling).
 *
 *   node packages/evidence-integrity/test/support/gen-vectors.ts           write the file and print its SHA-512
 *   node packages/evidence-integrity/test/support/gen-vectors.ts --check   exit 1 unless the committed file is current
 *
 * Every hand-written expectation is compared with this implementation while generating, and any disagreement stops the
 * generator (a disagreement is a defect in one of them, to be resolved against the specification). Values marked
 * COMPUTE are computed here and are confirmed independently by the Python confirmer and the operating-system tools.
 * The published L0 known answers must also equal node:crypto. The pin in core/constants.ts must be updated in the same
 * change as the file.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { actualFor, type Vector } from "../../src/core/vectors.ts";
import type { Effect, Observation } from "../../src/core/observations.ts";
import { performIdentity } from "../../src/node/identity.ts";
import { allCases, type Case } from "./vector-cases.ts";

export const VECTOR_FILE = fileURLToPath(new URL("../../../../conformance/wwip-vectors-0.1.json", import.meta.url));

/** Run a pure generator whose effects are all identity effects, synchronously. */
export function runIdentityEffects<T>(gen: Generator<Effect, T, Observation>): T {
  let step = gen.next();
  while (!step.done) {
    const effect = step.value;
    if (effect.layer !== "identity") throw new Error(`unexpected ${effect.op}`);
    step = gen.next(performIdentity(effect));
  }
  return step.value;
}

export function buildVectorFile(): { text: string; mismatches: string[] } {
  const mismatches: string[] = [];
  const vectors = allCases().map((c: Case) => {
    const probe: Vector = { id: c.id, kind: c.kind, input: c.input, expected: c.expected === "COMPUTE" ? {} : c.expected };
    const actual = runIdentityEffects(actualFor(probe));
    if (actual === "INTERRUPTED") throw new Error("interrupted");
    if (c.expected === "COMPUTE") {
      if (c.kind === "MANIFEST" && actual["admission"] !== "ADMITTED") mismatches.push(`${c.id}: expected an admitted manifest, got ${JSON.stringify(actual)}`);
      return { id: c.id, kind: c.kind, input: c.input, expected: actual };
    }
    if (JSON.stringify(sortKeys(actual)) !== JSON.stringify(sortKeys(c.expected))) mismatches.push(`${c.id}: expected ${JSON.stringify(c.expected)}, implementation gave ${JSON.stringify(actual)}`);
    return { id: c.id, kind: c.kind, input: c.input, expected: c.expected };
  });
  const file = { type: "walletwall.integrity.conformance-vectors", vectorsVersion: "0.1", profileVersion: "0.1", vectors };
  return { text: `${JSON.stringify(file, null, 1)}\n`, mismatches };
}

function sortKeys(o: Record<string, string | null>): Record<string, string | null> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { text, mismatches } = buildVectorFile();
  for (const m of mismatches) console.error(`MISMATCH ${m}`);
  if (mismatches.length > 0) process.exit(1);
  const digest = createHash("sha512").update(text).digest("hex");
  if (process.argv.includes("--check")) {
    const current = readFileSync(VECTOR_FILE, "utf8");
    if (current !== text) {
      console.error("conformance/wwip-vectors-0.1.json is out of date");
      process.exit(1);
    }
    console.log(`current: ${digest}`);
  } else {
    writeFileSync(VECTOR_FILE, text);
    console.log(`wrote ${Buffer.byteLength(text)} bytes, ${(JSON.parse(text) as { vectors: unknown[] }).vectors.length} vectors, SHA-512 ${digest}`);
  }
}
