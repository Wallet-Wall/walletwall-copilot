/**
 * Documents and wording (T-DOC, T-SCH-02): the experimental, pre-release and unaudited designation; no claim of FIPS
 * validation, audit, certification, race-free verification, authenticated time or runtime self-attestation; no private
 * reference or review scaffolding in the public profile; no maturity member in any schema. Every scan runs with planted
 * positive controls.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { helpText, versionText } from "../src/core/human.ts";
import { pinsHelpText, pinsVersionText } from "../src/core/pins.ts";
import { ROOT, sha512 } from "./support/harness.ts";

const read = (r: string): string => readFileSync(join(ROOT, r), "utf8");
const PROFILE = "spec/INTEGRITY_PROFILE.md";
const TEXTS: Record<string, string> = {
  [PROFILE]: read(PROFILE),
  "packages/evidence-integrity/README.md": read("packages/evidence-integrity/README.md"),
  "conformance/wwip-python/README.md": read("conformance/wwip-python/README.md"),
  "conformance/wwip-interop/README.md": read("conformance/wwip-interop/README.md"),
  "spec/COMMITMENT_DOMAINS.md": read("spec/COMMITMENT_DOMAINS.md"),
  "conformance/wwip-domains/README.md": read("conformance/wwip-domains/README.md"),
  "conformance/wwip-interop/INTEGRATION.md": read("conformance/wwip-interop/INTEGRATION.md"),
  "conformance/wwip-interop/published/README.md": read("conformance/wwip-interop/published/README.md"),
  help: helpText("evidence-verify"),
  version: versionText("evidence-verify", "0.1.0"),
  pinsHelp: pinsHelpText("evidence-pins"),
  pinsVersion: pinsVersionText("evidence-pins"),
};
/** SHA-512 of spec/INTEGRITY_PROFILE.md as first merged (141,039 bytes, LF only). */
const PROFILE_SHA512 = "a07f0966ed9f491b79c74b1e25ed8a62b14278dc70d77634d4640f80464784a2c244b35e42b0d06f851be37e4375bac8c927a140066652ea5fb9008b5ef25e8d";
const DESIGNATION = /experimental, pre-release and unaudited/i;
const NEGATION = /\b(?:not|never|no|none|nor|without|cannot|reject(?:s|ed)?|ban(?:s|ned)?|prohibit(?:s|ed)?|forbid(?:s|den)?|den(?:y|ies)|avoid|refus(?:e|es|ed)|unsupported|un(?:audited|reviewed))\b|n't\b/i;
const CLAIMS: [string, RegExp][] = [
  ["FIPS validation", /FIPS[\s-]*(?:140[\s-]*)?validat/i],
  ["audited", /\baudited\b/i],
  ["certified", /\bcertified\b/i],
  ["race-free verification", /race[\s-]*free/i],
  ["authenticated time", /authenticated time/i],
  ["runtime self-attestation", /self[\s-]*attest/i],
  ["post-quantum assurance", /post[\s-]*quantum (?:assurance|secure|safe|proof)/i],
  ["production ready", /production[\s-]*(?:ready|grade)/i],
];

/** Lines that make one of the claims without a negation on that line or the line before. */
export function unnegatedClaims(text: string): string[] {
  const lines = text.split("\n");
  const hits: string[] = [];
  lines.forEach((l, i) => {
    for (const [label, re] of CLAIMS) if (re.test(l) && !NEGATION.test(l) && !NEGATION.test(lines[i - 1] ?? "")) hits.push(`${label}: line ${i + 1}`);
  });
  return hits;
}

/**
 * Public texts name only public WalletWall repositories, which live under the Wallet-Wall organization: any other
 * "owner/walletwall..." reference is treated as a private one. No private name is written here.
 */
const PRIVATE: [string, RegExp][] = [
  ["repository outside the public organization", /(?<![A-Za-z0-9-])(?!Wallet-Wall\/)[A-Za-z0-9][A-Za-z0-9-]*\/walletwall[A-Za-z0-9._-]*/i],
  ["local path", /\b[A-Za-z]:[\\/][A-Za-z]|\/Users\/|\/home\/(?!runner\b)|\/mnt\/[a-z]\//],
  ["e-mail address", /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/],
  ["review scaffolding", /OD-EI-\d|\bC-\d{2}\b|\bR1\/|\bNS-0\d|EI-1-SPEC|Amendment 1|supersession register/],
];
export function privateReferences(text: string): string[] {
  return PRIVATE.filter(([, re]) => re.test(text)).map(([label]) => label);
}

describe("T-DOC documents and wording", () => {
  test("T-DOC-01 the profile text, the package README, help and version state the experimental, pre-release and unaudited designation", () => {
    for (const [name, text] of Object.entries(TEXTS)) if (name !== "conformance/wwip-python/README.md") assert.match(text, DESIGNATION, name);
    assert.ok(TEXTS[PROFILE]!.startsWith("# WalletWall Integrity Profile (WWIP) 0.1\n\n**Status: experimental, pre-release and unaudited.**"));
  });
  test("T-DOC-02 phrase scan of the new texts: no claim of FIPS validation, audit, certification, race-free verification, authenticated time or runtime self-attestation; positive control", () => {
    for (const [name, text] of Object.entries(TEXTS)) assert.deepEqual(unnegatedClaims(text), [], name);
    assert.deepEqual(unnegatedClaims("This verifier is certified.\nIt gives race-free verification."), ["certified: line 1", "race-free verification: line 2"]);
    assert.deepEqual(unnegatedClaims("It is not certified."), []);
  });
  test("T-DOC-03 private-reference and scaffolding scan of the public profile and READMEs, with planted positive controls", () => {
    for (const name of [PROFILE, "packages/evidence-integrity/README.md", "conformance/wwip-python/README.md", "conformance/wwip-interop/README.md", "spec/COMMITMENT_DOMAINS.md", "conformance/wwip-domains/README.md", "conformance/wwip-interop/INTEGRATION.md", "conformance/wwip-interop/published/README.md", "pinsHelp", "pinsVersion"]) {
      assert.deepEqual(privateReferences(TEXTS[name]!), [], name);
    }
    const plants = [`see ${["someone", "walletwall"].join("/")}`, ["C:", "dev", "x"].join("/"), `mail ${["a.b", "example.org"].join("@")}`, "as OD-EI-12 decided", "resolves C-09", "per NS-03"];
    for (const plant of plants) {
      assert.ok(privateReferences(`${TEXTS[PROFILE]!}\n${plant}\n`).length > 0, plant);
    }
    // Negative control: a public organization reference, bare or in a URL, is never read as a private one.
    assert.deepEqual(privateReferences("see Wallet-Wall/walletwall-copilot and https://github.com/Wallet-Wall/walletwall-copilot/pulls"), []);
  });
  test("T-DOC-04 the WWIP 0.1 profile text is byte-identical to the text first merged: a rule changes only by a new version, never in place; positive control", () => {
    const bytes = readFileSync(join(ROOT, PROFILE));
    assert.equal(sha512(bytes), PROFILE_SHA512, "spec/INTEGRITY_PROFILE.md changed: WWIP 0.1 is frozen (its sections 0 and 1); a change belongs in a new version");
    assert.ok(!bytes.includes(13), "LF only");
    assert.notEqual(sha512(`${TEXTS[PROFILE]!} `), PROFILE_SHA512);
  });
});

describe("T-SCH-02 no maturity member in any schema (I-26)", () => {
  const MATURITY = /\b(?:experimental|preRelease|pre_release|prerelease|maturity|stability|stable|audited|certified|beta|alpha)\b/i;
  test("T-SCH-02 the schema definitions (section 15 member tables and the output builders) have no maturity member; positive control", () => {
    const section15 = TEXTS[PROFILE]!.slice(TEXTS[PROFILE]!.indexOf("## 15. Outputs"), TEXTS[PROFILE]!.indexOf("### 15.4"));
    const members = [...section15.matchAll(/^\| `([A-Za-z]+)`/gm)].map((m) => m[1]!);
    assert.ok(members.length > 30);
    assert.deepEqual(members.filter((m) => MATURITY.test(m)), []);
    const objects = read("packages/evidence-integrity/src/core/objects.ts");
    const keys = [...objects.matchAll(/^\s+readonly ([A-Za-z]+)[?]?:/gm)].map((m) => m[1]!);
    assert.ok(keys.length > 30);
    assert.deepEqual(keys.filter((k) => MATURITY.test(k)), []);
    assert.deepEqual(["status", "experimental"].filter((k) => MATURITY.test(k)), ["experimental"]);
  });
});
