/**
 * The commitment-domain registry draft (spec/COMMITMENT_DOMAINS.md; T-DOM): the shipped registry and its pin, that it
 * carries the WWIP 0.1 registry unchanged, that the tags this repository really uses fit it, the cross-language
 * vectors, the reserved prefix family, that L0 stays unrestricted, the run-time tag guard of the identity layer, that
 * the WWIP 0.1 verifier does not depend on the draft, that the document and the registry file agree, and the Python
 * confirmer. Every scan and every refusal runs with a planted positive control.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, describe, test } from "node:test";
import { createOwnedRun } from "../../mcp/test/support/owned-temp.ts";
import {
  DRAFT_REGISTRY_FILE_SHA512, DRAFT_VECTOR_FILE_SHA512, REGISTRY_CODES, REGISTRY_LIMITS, REGISTRY_TYPE, REGISTRY_VERSION, admitRegistryBytes, checkTag, classifyLeadingBytes, familyRelation,
  type RegistryAdmission,
} from "../src/core/domains.ts";
import type { Effect } from "../src/core/observations.ts";
import type { ResultObject } from "../src/core/objects.ts";
import { fingerprintRun, type RunOutcome } from "../src/core/run.ts";
import { decodeText, parseJsonText } from "../src/core/text.ts";
import { RESERVED_TAGS, TAGS, type RegistryTag } from "../src/core/vocabulary.ts";
import { l1Digest, performIdentity, preimage } from "../src/node/identity.ts";
import {
  DOMAIN_REGISTRY_FILE, DOMAIN_VECTOR_FILE, actualForDomain, buildDomainVectorFile, parseDomainVectorFile, sameExpectation, shippedRegistry,
} from "./support/domain-vectors.ts";
import { CHECKED_AT, PLATFORM, ROOT, VERIFIER, drive, fixture, manifestValue, runJson, sha512, writeManifest, type Fixture } from "./support/harness.ts";

const read = (r: string): string => readFileSync(join(ROOT, r), "utf8");
const bytesOf = (s: string): Uint8Array => Buffer.from(s, "latin1");
const DOC = read("spec/COMMITMENT_DOMAINS.md");
const PROFILE = read("spec/INTEGRITY_PROFILE.md");
const REGISTRY_TEXT = readFileSync(DOMAIN_REGISTRY_FILE, "utf8");
const registry = shippedRegistry();

const fixtures: Fixture[] = [];
afterEach(() => {
  while (fixtures.length > 0) fixtures.pop()!.cleanup();
});
const workRun = createOwnedRun();
after(() => workRun.dispose());
const work = (name: string, content: string | Uint8Array): string => {
  const p = join(workRun.dir, name);
  writeFileSync(p, content);
  return p;
};

/** The parsed registry file, loosely typed so that a test can break it. */
interface Loose {
  [k: string]: unknown;
  namespaces: unknown[];
  tags: unknown[];
  reservedPrefixFamilies: unknown[];
}
/** The shipped registry with one change, as file bytes. */
function shippedWith(change: (r: Loose) => void): Uint8Array {
  const r = JSON.parse(REGISTRY_TEXT) as Loose;
  change(r);
  return Buffer.from(JSON.stringify(r));
}
const refusal = (a: RegistryAdmission): string => (a.ok ? "VALID" : `${a.code} ${a.pointer ?? "-"}`);

/** Pairs in which one tag is a prefix of, or equal to, another (CD-8). */
export function prefixConflicts(tags: readonly string[]): string[] {
  const out: string[] = [];
  tags.forEach((a, i) => tags.forEach((b, j) => {
    if (i !== j && b.startsWith(a)) out.push(`${a} < ${b}`);
  }));
  return out;
}

/** Every domain-tag literal in the WallPrint sources of this repository. */
function wallprintSourceTags(): string[] {
  const dir = join(ROOT, "packages", "mcp", "src", "wallprint");
  const found = new Set<string>();
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
    for (const m of readFileSync(join(dir, f), "utf8").matchAll(/["'`](walletwall\.[a-z0-9.-]+\/[0-9][0-9a-z.]*\/[a-z0-9-]+)["'`]/g)) found.add(m[1]!);
  }
  return [...found].sort();
}

describe("T-DOM the commitment-domain registry draft", () => {
  test("T-DOM-01 the shipped registry file is the pinned one and is admitted: five namespaces, the five WWIP 0.1 tags, one family with two assigned members", () => {
    assert.equal(sha512(readFileSync(DOMAIN_REGISTRY_FILE)), DRAFT_REGISTRY_FILE_SHA512, "the registry file changed: update its pin in the same change, in review");
    const a = admitRegistryBytes(readFileSync(DOMAIN_REGISTRY_FILE));
    assert.ok(a.ok, refusal(a));
    const parsed = JSON.parse(REGISTRY_TEXT) as Record<string, unknown>;
    assert.deepEqual([parsed["type"], parsed["registryVersion"]], [REGISTRY_TYPE, REGISTRY_VERSION]);
    assert.deepEqual([a.registry.namespaces.length, a.registry.tags.length, a.registry.families.length], [5, 5, 1]);
    assert.deepEqual(a.registry.families[0]!.assigned, [{ number: "1", prefix: "rv1-apd/" }, { number: "2", prefix: "rv2-apd/" }]);
    assert.ok(!REGISTRY_TEXT.includes("\r") && REGISTRY_TEXT.endsWith("}\n"), "LF only, one final LF");
  });

  test("T-DOM-02 the draft carries the WWIP 0.1 registry unchanged: the same tags with the same statuses as the profile's section 8 and the verifier's vocabulary, and the WallPrint row as delegated namespaces", () => {
    const listed = (status: string): string[] => registry.tags.filter((t) => t.status === status).map((t) => t.tag);
    assert.deepEqual(listed("ACTIVE"), Object.values(TAGS).sort());
    assert.deepEqual(listed("RESERVED"), [...RESERVED_TAGS].sort());
    assert.ok(registry.tags.every((t) => t.since === "0.1" && t.tag.startsWith("walletwall.integrity/")), "the draft registers no tag of its own");
    // The profile's own table, read from its text.
    const section8 = PROFILE.slice(PROFILE.indexOf("## 8. L1"), PROFILE.indexOf("## 9. Manifest"));
    const rows = section8.split("\n").filter((l) => l.startsWith("| `walletwall.integrity/"));
    const fromProfile = rows.flatMap((row) => {
      const cells = row.split("|").map((c) => c.trim());
      return [...cells[1]!.matchAll(/`([^`]+)`/g)].map((m) => `${m[1]!} ${cells[3]!.toUpperCase()}`);
    });
    assert.equal(fromProfile.length, 5);
    assert.deepEqual(fromProfile.sort(), registry.tags.map((t) => `${t.tag} ${t.status}`).sort());
    for (const prefix of ["walletwall.wallprint.attestation/", "walletwall.wallprint.trust-checkpoint/"]) assert.ok(section8.includes(`\`${prefix}...\``), prefix);
    const wallprint = registry.namespaces.filter((n) => n.owner === "WALLPRINT");
    assert.deepEqual(wallprint.map((n) => `${n.prefix} ${n.governance}`), [
      "walletwall.wallprint.attestation/ DELEGATED", "walletwall.wallprint.governance-authorization/ DELEGATED", "walletwall.wallprint.trust-checkpoint/ DELEGATED",
    ]);
    assert.deepEqual(registry.namespaces.filter((n) => n.governance === "CLOSED").map((n) => `${n.prefix} ${n.owner}`), ["walletwall.integrity/ WWIP"]);
  });

  test("T-DOM-03 the tags this repository really uses fit the registry: WWIP's are registered, WallPrint's lie in WallPrint's delegated namespaces, the whole set is prefix-free and none is related to a reserved family; positive controls", () => {
    const wwip = [...Object.values(TAGS), ...RESERVED_TAGS];
    const wallprint = wallprintSourceTags();
    assert.ok(wallprint.length >= 5, `the source scan found ${wallprint.length} WallPrint tags`);
    for (const t of wwip) assert.deepEqual([checkTag(registry, bytesOf(t)).owner, checkTag(registry, bytesOf(t)).status.startsWith("REGISTERED_")], ["WWIP", true], t);
    for (const t of wallprint) assert.deepEqual(checkTag(registry, bytesOf(t)), { status: "DELEGATED", owner: "WALLPRINT" }, `${t}: register its namespace before using it`);
    const all = [...wwip, ...wallprint];
    assert.deepEqual(prefixConflicts(all), []);
    for (const t of all) {
      assert.equal(classifyLeadingBytes(registry, bytesOf(t)).relation, "NONE", t);
      assert.equal(classifyLeadingBytes(registry, bytesOf(`${t}\x00{}`)).relation, "NONE", t);
    }
    // Positive controls: an extension of a registered tag, a tag in no namespace, and a tag that begins with a member.
    assert.deepEqual(prefixConflicts([...all, `${TAGS.manifest}-v2`]), [`${TAGS.manifest} < ${TAGS.manifest}-v2`]);
    assert.deepEqual(checkTag(registry, bytesOf("walletwall.wallprint.other/0.1/x")), { status: "UNREGISTERED", owner: null });
    assert.equal(classifyLeadingBytes(registry, bytesOf("rv2-apd/0.1/x")).relation, "MEMBER");
  });

  test("T-DOM-04 the committed vector file is current, is the pinned one and meets its closed schema; every vector passes; every refusal code but the size limit has a vector", () => {
    const committed = readFileSync(DOMAIN_VECTOR_FILE);
    assert.ok(committed.length <= 1048576, "the vector file is within its size limit");
    assert.equal(sha512(committed), DRAFT_VECTOR_FILE_SHA512, "the vector file changed: update its pin in the same change, in review");
    const built = buildDomainVectorFile();
    assert.deepEqual(built.mismatches, []);
    assert.equal(committed.toString("utf8"), built.text, "regenerate with test/support/domain-vectors.ts");
    const decoded = decodeText(committed);
    assert.ok(decoded.ok);
    const parsed = parseJsonText(decoded.text, 4);
    assert.ok(parsed.ok, "nesting bound 4");
    const vectors = parseDomainVectorFile(parsed.value);
    assert.ok(vectors !== null && vectors.length > 150);
    assert.equal((parsed.value as Record<string, unknown>)["registrySha512"], DRAFT_REGISTRY_FILE_SHA512, "the vectors name the registry file they were written against");
    for (const v of vectors) assert.ok(sameExpectation(actualForDomain(v, registry), v.expected), v.id);
    const covered = new Set(vectors.filter((v) => v.kind === "REGISTRY").map((v) => v.expected["code"]));
    assert.deepEqual(REGISTRY_CODES.filter((c) => !covered.has(c)), ["REGISTRY_TOO_LARGE"]);
    // Positive control: a vector with a wrong expectation is noticed, and a file outside the schema is refused.
    const first = vectors[0]!;
    assert.ok(!sameExpectation(actualForDomain({ ...first, expected: { verdict: "REFUSED", code: "MALFORMED", pointer: null } }, registry), { verdict: "REFUSED", code: "MALFORMED", pointer: null }));
    assert.equal(parseDomainVectorFile({ ...(parsed.value as object), extra: "x" }), null);
  });

  test("T-DOM-05 the registry text limit at its boundary: 262,144 bytes admitted, one byte more refused before any decoding", () => {
    const body = Buffer.from(REGISTRY_TEXT);
    const pad = (total: number): Uint8Array => Buffer.concat([body, Buffer.alloc(total - body.length, 0x20)]);
    assert.equal(REGISTRY_LIMITS.registryTextBytes, 262144);
    assert.equal(refusal(admitRegistryBytes(pad(262144))), "VALID");
    assert.equal(refusal(admitRegistryBytes(pad(262145))), "REGISTRY_TOO_LARGE -");
    const invalid = Buffer.alloc(262145, 0xff);
    assert.equal(refusal(admitRegistryBytes(invalid)), "REGISTRY_TOO_LARGE -", "the limit precedes decoding");
  });

  test("T-DOM-06 negative controls on the shipped registry itself: each rule it relies on refuses a one-step violation", () => {
    const tag = (t: string): unknown => ({ tag: t, status: "RESERVED", since: "0.2" });
    const cases: [string, Uint8Array, string][] = [
      ["an extension of a registered tag", shippedWith((r) => r.tags.splice(1, 0, tag("walletwall.integrity/0.1/manifest-v2"))), "TAG_PREFIX_CONFLICT /tags/1"],
      ["a tag inside WallPrint's namespace", shippedWith((r) => r.tags.push(tag("walletwall.wallprint.attestation/0.1/record-publication"))), "TAG_IN_DELEGATED_NAMESPACE /tags/5"],
      ["a tag in no namespace", shippedWith((r) => r.tags.unshift(tag("example/0.1/x"))), "TAG_OUTSIDE_NAMESPACE /tags/0"],
      ["a tag that begins with a reserved member", shippedWith((r) => r.tags.unshift(tag("rv2-apd/0.1/x"))), "TAG_OUTSIDE_NAMESPACE /tags/0"],
      ["a namespace inside WWIP's", shippedWith((r) => r.namespaces.splice(1, 0, { prefix: "walletwall.integrity/0.1/", owner: "OTHER", governance: "DELEGATED", definedBy: "x" })), "NAMESPACE_OVERLAP /namespaces/1"],
      ["a namespace outside the root", shippedWith((r) => r.namespaces.unshift({ prefix: "rv2-apd/", owner: "OTHER", governance: "DELEGATED", definedBy: "x" })), "NAMESPACE_ROOT /namespaces/0"],
      ["an assigned member that is not head, number, tail", shippedWith((r) => ((r.reservedPrefixFamilies[0] as { assigned: { prefix: string }[] }).assigned[1]!.prefix = "rv2-apd")), "ASSIGNMENT_MISMATCH /reservedPrefixFamilies/0/assigned/1"],
      ["a second family whose head is a prefix of the first's", shippedWith((r) => r.reservedPrefixFamilies.push({ id: "rv-other", owner: "OTHER", head: "r", variable: "DECIMAL_DIGITS", tail: "/", assigned: [] })), "FAMILY_OVERLAP /reservedPrefixFamilies/1"],
      ["a family whose members are WWIP tags", shippedWith((r) => r.reservedPrefixFamilies.unshift({ id: "aa-first", owner: "OTHER", head: "walletwall.integrity/", variable: "DECIMAL_DIGITS", tail: ".1/", assigned: [] })), "RESERVED_FAMILY_CONFLICT /namespaces/0"],
      ["the version WWIP 0.1 would have", shippedWith((r) => (r["registryVersion"] = "0.1")), "UNSUPPORTED_VERSION /registryVersion"],
      ["a later draft", shippedWith((r) => (r["registryVersion"] = "0.2-draft.2")), "UNSUPPORTED_VERSION /registryVersion"],
      ["a status member", shippedWith((r) => (r["status"] = "DRAFT")), "MALFORMED -"],
    ];
    for (const [name, bytes, expected] of cases) assert.equal(refusal(admitRegistryBytes(bytes)), expected, name);
    assert.equal(refusal(admitRegistryBytes(shippedWith(() => undefined))), "VALID", "the unchanged registry, re-serialized, is admitted (control)");
  });

  test("T-DOM-07 property over generated byte strings: the relation to the rv-apd family equals an independent formulation, and MEMBER reports the longest digit run", () => {
    const family = registry.families[0]!;
    const member = /^rv([0-9]+)-apd\//;
    const partial = /^(?:|r|rv[0-9]*|rv[0-9]+(?:-|-a|-ap|-apd))$/;
    const alphabet = ["r", "v", "0", "2", "-", "a", "p", "d", "/", "x"];
    const seeds: string[] = [""];
    for (let len = 1, level = [""]; len <= 4; len++) {
      level = level.flatMap((s) => alphabet.map((c) => s + c));
      seeds.push(...level);
    }
    let members = 0;
    let partials = 0;
    for (const s of seeds) {
      for (const candidate of [s, `rv${s}`, `rv2${s}`, `rv${s}-apd/`, `${s}rv2-apd/`, `rv2-apd${s}`, `rv2-ap${s}`, `rv2-apd/${s}`]) {
        const got = familyRelation(family, bytesOf(candidate));
        const m = member.exec(candidate);
        if (m) {
          members++;
          assert.deepEqual(got, { relation: "MEMBER", number: m[1]! }, candidate);
        } else if (partial.test(candidate)) {
          partials++;
          assert.deepEqual(got, { relation: "PARTIAL" }, candidate);
        } else assert.deepEqual(got, { relation: "NONE" }, candidate);
      }
    }
    assert.ok(seeds.length === 11111 && members > 10000 && partials > 100, `${seeds.length} seeds, ${members} members, ${partials} partials`);
    assert.deepEqual(classifyLeadingBytes(registry, bytesOf("rv1-apd/x")), { relation: "MEMBER", family: "rv-apd", number: "1", assignment: "ASSIGNED" });
    assert.deepEqual(classifyLeadingBytes(registry, bytesOf("rv3-apd/x")), { relation: "MEMBER", family: "rv-apd", number: "3", assignment: "UNASSIGNED" });
  });

  test("T-DOM-08 L0 stays unrestricted (CD-12): files that begin with reserved members are fingerprinted and checked by the WWIP 0.1 verifier exactly as any other file, with no finding", async () => {
    const contents: Record<string, string> = { "member-2.txt": "rv2-apd/ and any bytes after it\n", "member-99.txt": "rv99-apd/", "member-1.txt": "rv1-apd/x", "ordinary.txt": "ordinary\n" };
    const f = fixture(contents);
    fixtures.push(f);
    for (const [name, content] of Object.entries(contents)) {
      const { outcome } = await drive(fingerprintRun({ target: join(f.root, name), expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }));
      const r: ResultObject = (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result;
      assert.deepEqual([r.outcome, r.fingerprint!.status, r.fingerprint!.descriptor!.digest, r.findings.map((x) => x.code)], ["SUCCESS", "NOT_COMPARED", sha512(content), []], name);
    }
    const declared = Object.entries(contents).sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, content]) => ({ path, content }));
    const manifest = writeManifest(join(f.out, "m.json"), manifestValue(declared));
    const run = runJson(["check", "--manifest", manifest, "--root", f.root]);
    assert.equal(run.code, 0, run.stdout + run.stderr);
    const result = run.json as unknown as ResultObject;
    assert.deepEqual([result.outcome, result.coverage!.complete, result.coverage!.counts!["matched"], result.findings.length], ["SUCCESS", true, "4", 0]);
  });

  test("T-DOM-09 no L1 preimage can begin with a reserved member: every namespace prefix and every tag, with its 0x00 boundary and any text, is unrelated to every family", () => {
    for (const prefix of [...registry.namespaces.map((n) => n.prefix), ...registry.tags.map((t) => t.tag)]) {
      for (const f of registry.families) assert.deepEqual(familyRelation(f, bytesOf(prefix)), { relation: "NONE" }, prefix);
    }
    for (const t of Object.values(TAGS)) assert.equal(classifyLeadingBytes(registry, preimage(t, '{"a":"rv2-apd/"}')).relation, "NONE", t);
    assert.equal(classifyLeadingBytes(registry, preimage(TAGS.manifest, "{}"))["relation"], "NONE");
    assert.equal(preimage(TAGS.manifest, "{}")[0], 0x77, "every registered preimage begins with 0x77; every rv-apd member with 0x72");
  });

  test("T-DOM-10 the identity layer refuses, at run time, a tag that is not an active WWIP 0.1 registry tag (TU-6): reserved tags, other specifications' tags and arbitrary text are an internal error, never a preimage", () => {
    const outside = [...RESERVED_TAGS, "walletwall.wallprint.attestation/0.1/record-publication", "walletwall.quantum-lab/0.1/artifact", "rv2-apd/x", "walletwall.integrity/0.1/manifest ", "walletwall.integrity/0.2/manifest", ""];
    for (const t of outside) {
      assert.throws(() => preimage(t as RegistryTag, "{}"), /not an active WWIP 0\.1 registry tag/, t);
      assert.throws(() => l1Digest(t as RegistryTag, {}), /not an active WWIP 0\.1 registry tag/, t);
      const effect = { op: "IDENTITY", layer: "identity", tag: t as RegistryTag, value: {}, stage: "EVALUATION", interruptible: true } as Extract<Effect, { layer: "identity" }>;
      assert.throws(() => performIdentity(effect), /not an active WWIP 0\.1 registry tag/, t);
    }
    // The two active tags are unaffected, byte for byte.
    for (const t of Object.values(TAGS)) {
      assert.deepEqual(Buffer.from(preimage(t, "{}")), Buffer.concat([Buffer.from(t, "ascii"), Buffer.from([0]), Buffer.from("{}", "ascii")]));
      assert.equal(l1Digest(t, {}).digest, sha512(Buffer.concat([Buffer.from(t, "ascii"), Buffer.from([0]), Buffer.from("{}", "ascii")])));
    }
  });

  test("T-DOM-11 the WWIP 0.1 verifier does not depend on the draft: no production module imports the registry module, which itself imports three pure core modules only; positive control", () => {
    // Any quoted module specifier that ends in domains.ts: from, a bare import, a dynamic import or a require.
    const importsDraft = (src: string): boolean => /["'`][^"'`\n]*domains\.ts["'`]/.test(src);
    const core = readdirSync(join(ROOT, "packages/evidence-integrity/src/core")).filter((n) => n.endsWith(".ts") && n !== "domains.ts").map((n) => `packages/evidence-integrity/src/core/${n}`);
    const production = [...core, "packages/evidence-integrity/src/node/identity.ts", "packages/evidence-integrity/src/node/fs-adapter.ts", "scripts/evidence-verify.ts"];
    assert.ok(production.length >= 19);
    assert.deepEqual(production.filter((f) => importsDraft(read(f))), []);
    const own = [...read("packages/evidence-integrity/src/core/domains.ts").matchAll(/^import\s[^;]*\sfrom\s+"([^"]+)";/gm)].map((m) => m[1]!).sort();
    assert.deepEqual(own, ["./bytes.ts", "./grammar.ts", "./text.ts"]);
    for (const plant of ['import { checkTag } from "./domains.ts";', 'const m = await import("../core/domains.ts");', 'import "./domains.ts";', "import { checkTag } from './domains.ts';", 'const m = require("./domains.ts");']) {
      assert.ok(importsDraft(plant), plant);
    }
    assert.ok(!importsDraft('import { utf8 } from "./bytes.ts"; // see domains.ts'));
  });

  test("T-DOM-12 the document and the registry file say the same thing: namespaces, tags, families, assigned members, refusal codes in order, and limits", () => {
    const section = (from: string, to: string): string => DOC.slice(DOC.indexOf(from), DOC.indexOf(to));
    const cells = (row: string): string[] => row.split("|").slice(1, -1).map((c) => c.trim().replaceAll("`", ""));
    const rows = (text: string, start: string): string[][] => text.split("\n").filter((l) => l.startsWith(start)).map(cells);
    assert.deepEqual(rows(section("## 3. Namespaces", "## 4. Registered tags"), "| `walletwall."), registry.namespaces.map((n) => [n.prefix, n.owner, n.governance, n.definedBy]));
    assert.deepEqual(rows(section("## 4. Registered tags", "## 5. Reserved prefix families"), "| `walletwall.").map((r) => r.slice(0, 3)), registry.tags.map((t) => [t.tag, t.status, t.since]));
    const five = rows(section("## 5. Reserved prefix families", "### 5.1"), "| `");
    assert.deepEqual(five.filter((r) => r.length === 6).map((r) => r.slice(0, 5)), registry.families.map((f) => [f.id, f.owner, f.head, f.variable, f.tail]));
    assert.deepEqual(five.filter((r) => r.length === 3), registry.families.flatMap((f) => f.assigned.map((m) => [f.id, m.number, m.prefix])));
    const admission = section("### 7.2 Admission", "### 7.3 Checking a tag");
    const ordered = rows(admission, "| ").flatMap((r) => (/^[1-6]$/.test(r[0]!) ? r[2]!.split(";").map((c) => c.trim()) : /^[A-Z_]+$/.test(r[0]!) ? [r[0]!] : [])).filter((c) => /^[A-Z][A-Z0-9_]+$/.test(c));
    assert.deepEqual(ordered, [...REGISTRY_CODES]);
    // Each limit is read from the place in the document that states it, so two limits cannot be swapped unnoticed.
    const stated = (re: RegExp): number => Number((re.exec(DOC)?.[1] ?? "missing").replaceAll(",", ""));
    assert.deepEqual({
      registryTextBytes: stated(/\| 1 \| the text is at most ([0-9,]+) bytes \|/),
      nestingDepth: stated(/one strict JSON value with nesting bound ([0-9]+),/),
      namespacesMax: stated(/"namespaces": \[ Namespace, \.\.\. \],\s+; 1 to ([0-9]+)/),
      tagsMax: stated(/"tags": \[ Tag, \.\.\. \],\s+; 0 to ([0-9]+)/),
      familiesMax: stated(/"reservedPrefixFamilies": \[ Family, \.\.\. \] \}\s+; 0 to ([0-9]+)/),
      assignedMax: stated(/"assigned": \[ Member, \.\.\. \] \}\s+; 0 to ([0-9]+)/),
      numberDigits: stated(/\| `MemberNumber` \| `\[1-9\]\[0-9\]\{0,([0-9]+)\}` \|/) + 1,
    }, { ...REGISTRY_LIMITS });
    assert.ok(DOC.includes(`"registryVersion": "${REGISTRY_VERSION}"`) && DOC.includes(`"type": "${REGISTRY_TYPE}"`));
  });
});

/** A working Python 3 interpreter, or null. */
function python(): string | null {
  for (const cmd of ["python3", "python"]) {
    const r = spawnSync(cmd, ["-c", "import sys; print(sys.version_info[0])"], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim() === "3") return cmd;
  }
  return null;
}
const CONFIRMER = join(ROOT, "conformance", "wwip-domains", "confirm_domains.py");

describe("T-DOM the Python confirmer of the registry draft (standard library only)", () => {
  const py = python();
  const run = (...args: string[]): { status: number | null; out: string } => {
    const r = spawnSync(py!, ["-I", "-W", "error", CONFIRMER, ...args], { encoding: "utf8" });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  test("T-DOM-13 the Python confirmer admits the shipped registry, reports the pinned SHA-512 and agrees with the reference on every vector; it imports the standard library only", () => {
    assert.ok(py !== null, "Python 3 is available on the CI runners");
    const total = (JSON.parse(readFileSync(DOMAIN_VECTOR_FILE, "utf8")) as { vectors: unknown[] }).vectors.length;
    const r = run();
    assert.equal(r.status, 0, r.out);
    assert.ok(r.out.includes(`registry: VALID sha512 ${DRAFT_REGISTRY_FILE_SHA512}`), r.out);
    assert.match(r.out, new RegExp(`domains-confirmer: total ${total} passed ${total} failed 0`));
    const source = readFileSync(CONFIRMER, "utf8");
    const modules = [...source.matchAll(/^\s*(?:import|from)\s+([A-Za-z_][\w.]*)/gm)].map((m) => m[1]!.split(".")[0]!);
    assert.ok(modules.length >= 3);
    for (const m of modules) assert.ok(["hashlib", "json", "os", "re", "sys", "__future__"].includes(m), `the confirmer imports ${m}`);
    assert.ok(!/\bjson\.loads?\b/.test(source), "the confirmer parses with its own strict reader");
  });
  test("T-DOM-14 positive controls for the Python confirmer: a wrong expectation fails naming its vector (exit 1); a registry of another version, one over the size limit, and one that is not the registry the vectors name, are refused (exit 2)", () => {
    assert.ok(py !== null);
    const file = JSON.parse(readFileSync(DOMAIN_VECTOR_FILE, "utf8")) as { vectors: { id: string; expected: Record<string, string | null> }[] };
    const target = file.vectors.find((v) => v.id === "leading-empty")!;
    assert.deepEqual(target.expected, { relation: "PARTIAL" });
    target.expected = { relation: "NONE" };
    const failed = run(DOMAIN_REGISTRY_FILE, work("wrong-vectors.json", `${JSON.stringify(file, null, 1)}\n`));
    assert.equal(failed.status, 1, failed.out);
    assert.match(failed.out, /FAIL leading-empty:/);
    assert.match(failed.out, /failed 1\b/);
    const other = run(work("other-version.json", shippedWith((r) => (r["registryVersion"] = "0.2"))), DOMAIN_VECTOR_FILE);
    assert.equal(other.status, 2, other.out);
    assert.ok(other.out.includes("registry: REFUSED UNSUPPORTED_VERSION /registryVersion"), other.out);
    // The size limit at its exact boundary: 262,144 bytes are admitted (and then are not the registry the vectors name), one more is refused.
    const padded = (total: number): Uint8Array => Buffer.concat([Buffer.from(REGISTRY_TEXT), Buffer.alloc(total - Buffer.byteLength(REGISTRY_TEXT), 0x20)]);
    const atLimit = run(work("at-limit.json", padded(262144)), DOMAIN_VECTOR_FILE);
    assert.equal(atLimit.status, 2, atLimit.out);
    assert.ok(atLimit.out.includes("registry: VALID sha512 ") && atLimit.out.includes("vectors: REFUSED REGISTRY_MISMATCH"), atLimit.out);
    const large = run(work("large.json", padded(262145)), DOMAIN_VECTOR_FILE);
    assert.equal(large.status, 2, large.out);
    assert.ok(large.out.includes("registry: REFUSED REGISTRY_TOO_LARGE -"), large.out);
    // A registry that is still admitted but is not the one the vectors were written against: reported as such.
    const edited = run(work("edited.json", shippedWith((r) => ((r.namespaces[0] as { definedBy: string }).definedBy = "elsewhere"))), DOMAIN_VECTOR_FILE);
    assert.equal(edited.status, 2, edited.out);
    assert.ok(edited.out.includes("registry: VALID sha512 ") && edited.out.includes("vectors: REFUSED REGISTRY_MISMATCH"), edited.out);
  });
});
