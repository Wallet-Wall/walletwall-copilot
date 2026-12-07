/**
 * Hand-written cases for the commitment-domain registry draft (spec/COMMITMENT_DOMAINS.md) and the generator of
 * conformance/wwip-domains/vectors-0.2-draft.json (L6 tooling).
 *
 *   node packages/evidence-integrity/test/support/domain-vectors.ts           write the file and print its SHA-512
 *   node packages/evidence-integrity/test/support/domain-vectors.ts --check   exit 1 unless the committed file is current
 *
 * Every expectation below is written by hand from the document and is compared with the TypeScript module while
 * generating; any disagreement stops the generator (a disagreement is a defect in one of them, to be resolved against
 * the document). The Python confirmer then checks the same expectations with its own code. The pin in
 * core/domains.ts must be updated in the same change as the file.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isHex512, isId } from "../../src/core/grammar.ts";
import { DRAFT_REGISTRY_FILE_SHA512, REGISTRY_CODES, REGISTRY_TYPE, REGISTRY_VERSION, admitRegistryBytes, checkTag, classifyLeadingBytes, type DomainRegistry } from "../../src/core/domains.ts";

export const DOMAIN_REGISTRY_FILE = fileURLToPath(new URL("../../../../conformance/wwip-domains/registry-0.2-draft.json", import.meta.url));
export const DOMAIN_VECTOR_FILE = fileURLToPath(new URL("../../../../conformance/wwip-domains/vectors-0.2-draft.json", import.meta.url));
export const DOMAIN_VECTORS_TYPE = "walletwall.integrity.commitment-domain-vectors";

export type DomainKind = "REGISTRY" | "TAG" | "LEADING";
export type Expected = Readonly<Record<string, string | null>>;
export interface DomainVector {
  readonly id: string;
  readonly kind: DomainKind;
  readonly input: { readonly hex: string; readonly registry?: string };
  readonly expected: Expected;
}

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
type Entry = { [k: string]: Json };
interface Draft {
  [k: string]: Json;
  namespaces: Entry[];
  tags: Entry[];
  reservedPrefixFamilies: (Entry & { assigned: Entry[] })[];
}

/** The draft as a plain JSON object, so that a case can remove or mistype a required member. */
const loose = (r: Draft): { [k: string]: Json } => r;
const BACKSLASH = String.fromCharCode(92);
const hexOf = (b: Uint8Array | string): string => Buffer.from(b).toString("hex");
const ns = (prefix: string, owner: string, governance: string): Entry => ({ prefix, owner, governance, definedBy: `${owner.toLowerCase()} spec` });
const tag = (t: string, status = "ACTIVE"): Entry => ({ tag: t, status, since: "0.1" });
const member = (number: string, head = "ab", tail = "-z/"): Entry => ({ number, prefix: `${head}${number}${tail}` });
const family = (id: string, head: string, tail: string, assigned: Entry[]): Entry & { assigned: Entry[] } => ({ id, owner: "GAMMA", head, variable: "DECIMAL_DIGITS", tail, assigned });

/** A small valid registry, unrelated to the shipped one, that every REGISTRY case starts from. */
function base(): Draft {
  return {
    type: REGISTRY_TYPE,
    registryVersion: REGISTRY_VERSION,
    namespaces: [ns("walletwall.a/", "ALPHA", "CLOSED"), ns("walletwall.b/", "BETA", "DELEGATED")],
    tags: [tag("walletwall.a/1/x"), tag("walletwall.a/1/y", "RESERVED")],
    reservedPrefixFamilies: [family("fam-one", "ab", "-z/", [member("1"), member("2")])],
  };
}
const text = (change: (r: Draft) => void = () => undefined): string => {
  const r = base();
  change(r);
  return JSON.stringify(r);
};

/** n entries named by a fixed-width index, so that they are sorted, distinct and prefix-free. */
const many = <T>(n: number, make: (index: string) => T): T[] => Array.from({ length: n }, (_, i) => make(String(i).padStart(3, "0")));
const VALID: Expected = { verdict: "VALID" };
const refused = (code: (typeof REGISTRY_CODES)[number], pointer: string | null = null): Expected => ({ verdict: "REFUSED", code, pointer });
const registry = (id: string, input: string | Uint8Array, expected: Expected): DomainVector => ({ id: `registry-${id}`, kind: "REGISTRY", input: { hex: hexOf(input) }, expected });
const changed = (id: string, change: (r: Draft) => void, expected: Expected): DomainVector => registry(id, text(change), expected);

function registryCases(): DomainVector[] {
  const plain = text();
  const rawBytes = (from: string, to: number[]): Uint8Array => {
    const at = plain.indexOf(from);
    return Buffer.concat([Buffer.from(plain.slice(0, at)), Buffer.from(to), Buffer.from(plain.slice(at + from.length))]);
  };
  return [
    // Admitted.
    registry("base-valid", plain, VALID),
    changed("minimal-valid", (r) => {
      r.namespaces = [ns("walletwall.a/", "ALPHA", "CLOSED")];
      r.tags = [];
      r.reservedPrefixFamilies = [];
    }, VALID),
    changed("assigned-numeric-order-valid", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("9"), member("10")]), VALID),
    changed("family-without-assignments-valid", (r) => (r.reservedPrefixFamilies[0]!.assigned = []), VALID),
    registry("whitespace-and-member-order-valid", JSON.stringify(Object.fromEntries(Object.entries(base()).reverse()), null, 2), VALID),
    // Text and JSON (checks 2 and 3).
    registry("bom", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(plain)]), refused("BOM_NOT_ALLOWED")),
    registry("invalid-utf8", rawBytes("alpha spec", [0xc0, 0x80]), refused("INVALID_UTF8")),
    registry("trailing-comma", `${plain.slice(0, -1)},}`, refused("JSON_SYNTAX")),
    registry("trailing-text", `${plain}x`, refused("JSON_SYNTAX")),
    registry("duplicate-member-by-escape", `{"${BACKSLASH}u0074ype":"x",${plain.slice(1)}`, refused("DUPLICATE_MEMBER")),
    changed("nesting-6", (r) => (r.reservedPrefixFamilies[0]!.assigned[0]!["prefix"] = ["ab1-z/"]), refused("NESTING_TOO_DEEP")),
    registry("lone-surrogate", plain.replace("alpha spec", `${BACKSLASH}ud800`), refused("LONE_SURROGATE")),
    registry("lone-surrogate-in-member-name", `{"${BACKSLASH}udc00":"x",${plain.slice(1)}`, refused("LONE_SURROGATE")),
    // Which problem is reported when a text has two: the first by text position; a surrogate only in otherwise good JSON.
    registry("duplicate-then-syntax", '{"a":"1","a" "2"}', refused("DUPLICATE_MEMBER")),
    registry("syntax-then-duplicate", '{"a":"1",,"a":"2"}', refused("JSON_SYNTAX")),
    registry("deep-then-syntax", "[[[[[[x", refused("NESTING_TOO_DEEP")),
    registry("deep-refused-where-it-opens", "[[[[[[", refused("NESTING_TOO_DEEP")),
    registry("five-levels-then-end-of-text", "[[[[[", refused("JSON_SYNTAX")),
    registry("lone-surrogate-then-duplicate", `{"a":"${BACKSLASH}ud800","a":"1"}`, refused("DUPLICATE_MEMBER")),
    registry("lone-surrogate-then-deep", `["${BACKSLASH}ud800",[[[[[[]]]]]]]`, refused("NESTING_TOO_DEEP")),
    registry("syntax-then-deep", "[x,[[[[[[]]]]]]]", refused("JSON_SYNTAX")),
    registry("lone-surrogate-then-syntax", `{"a":"${BACKSLASH}ud800",}`, refused("JSON_SYNTAX")),
    registry("duplicate-member-by-escaped-pair", `{"${String.fromCodePoint(0x1f600)}":"1","${BACKSLASH}ud83d${BACKSLASH}ude00":"2"}`, refused("DUPLICATE_MEMBER")),
    registry("escaped-pair-is-not-lone", plain.replace("alpha spec", `${BACKSLASH}ud83d${BACKSLASH}ude00`), refused("MALFORMED")),
    // Selector (check 4).
    registry("root-number", "7", refused("NOT_AN_OBJECT", "")),
    registry("root-array", "[]", refused("NOT_AN_OBJECT", "")),
    changed("wrong-type", (r) => (r["type"] = "walletwall.integrity.manifest"), refused("WRONG_TYPE", "/type")),
    changed("type-missing", (r) => delete r["type"], refused("WRONG_TYPE", "/type")),
    changed("version-0.1", (r) => (r["registryVersion"] = "0.1"), refused("UNSUPPORTED_VERSION", "/registryVersion")),
    changed("version-0.2", (r) => (r["registryVersion"] = "0.2"), refused("UNSUPPORTED_VERSION", "/registryVersion")),
    changed("version-draft-2", (r) => (r["registryVersion"] = "0.2-draft.2"), refused("UNSUPPORTED_VERSION", "/registryVersion")),
    changed("version-is-a-json-number", (r) => (r["registryVersion"] = 0.2), refused("UNSUPPORTED_VERSION", "/registryVersion")),
    changed("version-missing", (r) => delete r["registryVersion"], refused("UNSUPPORTED_VERSION", "/registryVersion")),
    changed("type-is-a-json-number", (r) => (r["type"] = 1), refused("WRONG_TYPE", "/type")),
    changed("type-and-version-wrong", (r) => {
      r["type"] = "x";
      r["registryVersion"] = "0.1";
    }, refused("WRONG_TYPE", "/type")),
    // Closed schema, grammars and counts (check 5).
    changed("unknown-root-member", (r) => (r["notes"] = "x"), refused("MALFORMED")),
    changed("tags-missing", (r) => delete loose(r)["tags"], refused("MALFORMED")),
    changed("tags-null", (r) => (loose(r)["tags"] = null), refused("MALFORMED")),
    changed("namespaces-empty", (r) => (r.namespaces = []), refused("MALFORMED")),
    changed("namespaces-65", (r) => (r.namespaces = many(65, (i) => ns(`walletwall.n${i}/`, "ALPHA", "DELEGATED"))), refused("MALFORMED")),
    changed("namespace-unknown-member", (r) => (r.namespaces[0]!["note"] = "x"), refused("MALFORMED")),
    changed("namespace-nested-value", (r) => (r.namespaces[0]!["definedBy"] = {}), refused("MALFORMED")),
    changed("namespace-prefix-empty", (r) => (r.namespaces[0]!["prefix"] = ""), refused("MALFORMED")),
    changed("owner-lowercase", (r) => (r.namespaces[0]!["owner"] = "alpha"), refused("MALFORMED")),
    changed("owner-begins-with-digit", (r) => (r.namespaces[0]!["owner"] = "1A"), refused("MALFORMED")),
    changed("owner-with-hyphen", (r) => (r.namespaces[0]!["owner"] = "A-B"), refused("MALFORMED")),
    changed("defined-by-empty", (r) => (r.namespaces[0]!["definedBy"] = ""), refused("MALFORMED")),
    changed("defined-by-delete-character", (r) => (r.namespaces[0]!["definedBy"] = `x${String.fromCharCode(127)}`), refused("MALFORMED")),
    changed("defined-by-with-spaces-valid", (r) => (r.namespaces[0]!["definedBy"] = "a b  c"), VALID),
    changed("head-empty", (r) => (r.reservedPrefixFamilies = [family("fam-one", "", "-z/", [])]), refused("MALFORMED")),
    changed("tail-empty", (r) => (r.reservedPrefixFamilies = [family("fam-one", "ab", "", [])]), refused("MALFORMED")),
    changed("tail-with-space", (r) => (r.reservedPrefixFamilies = [family("fam-one", "ab", "- z/", [])]), refused("MALFORMED")),
    changed("head-with-space", (r) => (r.reservedPrefixFamilies = [family("fam-one", "a b", "-z/", [])]), refused("MALFORMED")),
    changed("tag-128-bytes-valid", (r) => (r.tags[0]!["tag"] = `walletwall.a/${"0".repeat(115)}`), VALID),
    changed("owner-1-character", (r) => (r.namespaces[0]!["owner"] = "A"), refused("MALFORMED")),
    changed("owner-41-characters", (r) => (r.namespaces[0]!["owner"] = "A".repeat(41)), refused("MALFORMED")),
    changed("owner-40-characters-valid", (r) => (r.namespaces[0]!["owner"] = "A".repeat(40)), VALID),
    // Counts at their limits and one past them.
    changed("namespaces-64-valid", (r) => {
      r.namespaces = many(64, (i) => ns(`walletwall.n${i}/`, "ALPHA", "DELEGATED"));
      r.tags = [];
    }, VALID),
    changed("tags-256-valid", (r) => (r.tags = many(256, (i) => tag(`walletwall.a/1/t${i}`))), VALID),
    changed("tags-257", (r) => (r.tags = many(257, (i) => tag(`walletwall.a/1/t${i}`))), refused("MALFORMED")),
    changed("families-16-valid", (r) => (r.reservedPrefixFamilies = many(16, (i) => family(`fam-${i}`, `f${i}-`, "-z/", []))), VALID),
    changed("families-17", (r) => (r.reservedPrefixFamilies = many(17, (i) => family(`fam-${i}`, `f${i}-`, "-z/", []))), refused("MALFORMED")),
    changed("assigned-64-valid", (r) => (r.reservedPrefixFamilies[0]!.assigned = Array.from({ length: 64 }, (_, i) => member(String(i + 1)))), VALID),
    changed("assigned-65", (r) => (r.reservedPrefixFamilies[0]!.assigned = Array.from({ length: 65 }, (_, i) => member(String(i + 1)))), refused("MALFORMED")),
    changed("governance-unknown", (r) => (r.namespaces[0]!["governance"] = "OPEN"), refused("MALFORMED")),
    changed("since-is-a-json-number", (r) => (r.tags[0]!["since"] = 0.1), refused("MALFORMED")),
    changed("tag-with-space", (r) => (r.tags[0]!["tag"] = "walletwall.a/1/ x"), refused("MALFORMED")),
    changed("tag-with-delete-character", (r) => (r.tags[0]!["tag"] = `walletwall.a/1/x${String.fromCharCode(127)}`), refused("MALFORMED")),
    changed("tag-129-bytes", (r) => (r.tags[0]!["tag"] = `walletwall.a/${"x".repeat(116)}`), refused("MALFORMED")),
    changed("status-unknown", (r) => (r.tags[0]!["status"] = "RETIRED"), refused("MALFORMED")),
    changed("family-id-too-short", (r) => (r.reservedPrefixFamilies[0]!["id"] = "ab"), refused("MALFORMED")),
    // Grammar lengths at their limits and one past them.
    changed("family-id-128-valid", (r) => (r.reservedPrefixFamilies[0]!["id"] = "f".repeat(128)), VALID),
    changed("family-id-129", (r) => (r.reservedPrefixFamilies[0]!["id"] = "f".repeat(129)), refused("MALFORMED")),
    changed("head-32-valid", (r) => (r.reservedPrefixFamilies = [family("fam-one", "h".repeat(32), "-z/", [])]), VALID),
    changed("head-33", (r) => (r.reservedPrefixFamilies = [family("fam-one", "h".repeat(33), "-z/", [])]), refused("MALFORMED")),
    changed("tail-32-valid", (r) => (r.reservedPrefixFamilies = [family("fam-one", "ab", "t".repeat(32), [])]), VALID),
    changed("tail-33", (r) => (r.reservedPrefixFamilies = [family("fam-one", "ab", "t".repeat(33), [])]), refused("MALFORMED")),
    changed("defined-by-128-valid", (r) => (r.namespaces[0]!["definedBy"] = "d".repeat(128)), VALID),
    changed("defined-by-129", (r) => (r.namespaces[0]!["definedBy"] = "d".repeat(129)), refused("MALFORMED")),
    changed("since-64-valid", (r) => (r.tags[0]!["since"] = "1".repeat(64)), VALID),
    changed("since-65", (r) => (r.tags[0]!["since"] = "1".repeat(65)), refused("MALFORMED")),
    changed("variable-unknown", (r) => (r.reservedPrefixFamilies[0]!["variable"] = "HEX_DIGITS"), refused("MALFORMED")),
    changed("tail-begins-with-digit", (r) => (r.reservedPrefixFamilies[0]!["tail"] = "1-z/"), refused("MALFORMED")),
    changed("head-ends-with-digit", (r) => (r.reservedPrefixFamilies = [family("fam-one", "ab1", "-z/", [])]), refused("MALFORMED")),
    changed("number-zero", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("0")]), refused("MALFORMED")),
    changed("number-leading-zero", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("01")]), refused("MALFORMED")),
    changed("number-21-digits", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("1".repeat(21))]), refused("MALFORMED")),
    changed("member-number-is-a-json-number", (r) => (r.reservedPrefixFamilies[0]!.assigned[0]!["number"] = 1), refused("MALFORMED")),
    changed("member-missing-prefix", (r) => delete r.reservedPrefixFamilies[0]!.assigned[0]!["prefix"], refused("MALFORMED")),
    // Semantic checks (check 6), code by code.
    changed("namespaces-not-sorted", (r) => r.namespaces.reverse(), refused("NOT_SORTED", "/namespaces/1")),
    changed("namespaces-duplicate", (r) => r.namespaces.splice(1, 0, ns("walletwall.a/", "ALPHA", "CLOSED")), refused("NOT_SORTED", "/namespaces/1")),
    changed("tags-not-sorted", (r) => r.tags.reverse(), refused("NOT_SORTED", "/tags/1")),
    changed("namespaces-and-tags-not-sorted", (r) => {
      r.namespaces.reverse();
      r.tags.reverse();
    }, refused("NOT_SORTED", "/namespaces/1")),
    changed("tags-duplicate", (r) => r.tags.splice(1, 0, tag("walletwall.a/1/x")), refused("NOT_SORTED", "/tags/1")),
    changed("families-not-sorted", (r) => r.reservedPrefixFamilies.unshift(family("fam-two", "cd", "-z/", [])), refused("NOT_SORTED", "/reservedPrefixFamilies/1")),
    changed("families-duplicate-id", (r) => r.reservedPrefixFamilies.push(family("fam-one", "cd", "-z/", [])), refused("NOT_SORTED", "/reservedPrefixFamilies/1")),
    changed("assigned-not-sorted", (r) => r.reservedPrefixFamilies[0]!.assigned.reverse(), refused("NOT_SORTED", "/reservedPrefixFamilies/0/assigned/1")),
    changed("assigned-bytewise-not-numeric", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("10"), member("9")]), refused("NOT_SORTED", "/reservedPrefixFamilies/0/assigned/1")),
    changed("assigned-duplicate", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("1"), member("1")]), refused("NOT_SORTED", "/reservedPrefixFamilies/0/assigned/1")),
    changed("assigned-across-64-bits-valid", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("18446744073709551615"), member("18446744073709551616")]), VALID),
    changed("assigned-across-64-bits-not-sorted", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("18446744073709551616"), member("18446744073709551615")]), refused("NOT_SORTED", "/reservedPrefixFamilies/0/assigned/1")),
    changed("assigned-above-64-bits-valid", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("18446744073709551616"), member("18446744073709551617")]), VALID),
    changed("assigned-above-64-bits-not-sorted", (r) => (r.reservedPrefixFamilies[0]!.assigned = [member("18446744073709551617"), member("18446744073709551616")]), refused("NOT_SORTED", "/reservedPrefixFamilies/0/assigned/1")),
    changed("not-sorted-assigned-before-the-next-family", (r) => (r.reservedPrefixFamilies = [family("fam-two", "ab", "-z/", [member("2"), member("1")]), family("fam-one", "cd", "-z/", [])]), refused("NOT_SORTED", "/reservedPrefixFamilies/0/assigned/1")),
    changed("namespace-outside-root", (r) => r.namespaces.unshift(ns("other.a/", "OTHER", "CLOSED")), refused("NAMESPACE_ROOT", "/namespaces/0")),
    changed("namespace-outside-root-long-enough", (r) => r.namespaces.unshift(ns("another.namespace/", "OTHER", "CLOSED")), refused("NAMESPACE_ROOT", "/namespaces/0")),
    changed("namespace-root-not-at-the-start", (r) => r.namespaces.push(ns("xwalletwall.a/", "OTHER", "CLOSED")), refused("NAMESPACE_ROOT", "/namespaces/2")),
    changed("namespace-root-in-upper-case", (r) => r.namespaces.unshift(ns("WalletWall.name/", "OTHER", "CLOSED")), refused("NAMESPACE_ROOT", "/namespaces/0")),
    changed("namespace-without-slash", (r) => r.namespaces.push(ns("walletwall.c", "ALPHA", "CLOSED")), refused("NAMESPACE_ROOT", "/namespaces/2")),
    changed("namespace-without-slash-long-enough", (r) => r.namespaces.push(ns("walletwall.cc", "ALPHA", "CLOSED")), refused("NAMESPACE_ROOT", "/namespaces/2")),
    changed("namespace-with-nothing-after-the-root", (r) => r.namespaces.unshift(ns("walletwall./", "ALPHA", "DELEGATED")), refused("NAMESPACE_ROOT", "/namespaces/0")),
    changed("namespace-overlap", (r) => r.namespaces.splice(1, 0, ns("walletwall.a/b/", "ALPHA", "CLOSED")), refused("NAMESPACE_OVERLAP", "/namespaces/1")),
    changed("tag-outside-namespace", (r) => r.tags.push(tag("walletwall.c/1/x")), refused("TAG_OUTSIDE_NAMESPACE", "/tags/2")),
    changed("tag-equals-namespace-prefix", (r) => r.tags.unshift(tag("walletwall.a/")), refused("TAG_OUTSIDE_NAMESPACE", "/tags/0")),
    changed("tag-in-delegated-namespace", (r) => r.tags.push(tag("walletwall.b/1/x")), refused("TAG_IN_DELEGATED_NAMESPACE", "/tags/2")),
    changed("tag-prefix-conflict", (r) => r.tags.splice(1, 0, tag("walletwall.a/1/xy")), refused("TAG_PREFIX_CONFLICT", "/tags/1")),
    changed("family-overlap-longer-head", (r) => r.reservedPrefixFamilies.push(family("fam-two", "abc", "-z/", [])), refused("FAMILY_OVERLAP", "/reservedPrefixFamilies/1")),
    changed("family-overlap-shorter-head", (r) => r.reservedPrefixFamilies.push(family("fam-two", "a", "-z/", [])), refused("FAMILY_OVERLAP", "/reservedPrefixFamilies/1")),
    changed("assignment-mismatch-number", (r) => (r.reservedPrefixFamilies[0]!.assigned[0]!["prefix"] = "ab3-z/"), refused("ASSIGNMENT_MISMATCH", "/reservedPrefixFamilies/0/assigned/0")),
    changed("assignment-mismatch-tail", (r) => (r.reservedPrefixFamilies[0]!.assigned[1]!["prefix"] = "ab2-z"), refused("ASSIGNMENT_MISMATCH", "/reservedPrefixFamilies/0/assigned/1")),
    changed("family-member-is-a-namespace", (r) => {
      r.namespaces.unshift(ns("walletwall.7/", "ALPHA", "CLOSED"));
      r.reservedPrefixFamilies = [family("fam-one", "walletwall.", "/", [])];
    }, refused("RESERVED_FAMILY_CONFLICT", "/namespaces/0")),
    changed("namespace-is-a-proper-prefix-of-a-family-member", (r) => (r.reservedPrefixFamilies = [family("fam-one", "walletwall.b/x", "/", [])]), refused("RESERVED_FAMILY_CONFLICT", "/namespaces/1")),
    // Precedence: codes are tried in order over the whole registry.
    changed("precedence-sort-before-root", (r) => {
      r.namespaces.unshift(ns("other.a/", "OTHER", "CLOSED"));
      r.tags.reverse();
    }, refused("NOT_SORTED", "/tags/1")),
    changed("precedence-outside-before-delegated", (r) => r.tags.push(tag("walletwall.b/1/x"), tag("walletwall.c/1/x")), refused("TAG_OUTSIDE_NAMESPACE", "/tags/3")),
    changed("precedence-root-before-overlap", (r) => {
      r.namespaces.splice(1, 0, ns("walletwall.a/b/", "ALPHA", "CLOSED"));
      r.namespaces.push(ns("walletwall.c", "ALPHA", "CLOSED"));
    }, refused("NAMESPACE_ROOT", "/namespaces/3")),
    changed("precedence-overlap-before-outside", (r) => {
      r.namespaces.splice(1, 0, ns("walletwall.a/b/", "ALPHA", "CLOSED"));
      r.tags.unshift(tag("other/1/x"));
    }, refused("NAMESPACE_OVERLAP", "/namespaces/1")),
    changed("precedence-delegated-before-prefix-conflict", (r) => {
      r.tags.splice(1, 0, tag("walletwall.a/1/xy"));
      r.tags.push(tag("walletwall.b/1/x"));
    }, refused("TAG_IN_DELEGATED_NAMESPACE", "/tags/3")),
    changed("precedence-prefix-conflict-before-family-overlap", (r) => {
      r.tags.splice(1, 0, tag("walletwall.a/1/xy"));
      r.reservedPrefixFamilies.push(family("fam-two", "abc", "-z/", []));
    }, refused("TAG_PREFIX_CONFLICT", "/tags/1")),
    changed("precedence-family-overlap-before-mismatch", (r) => {
      r.reservedPrefixFamilies[0]!.assigned[0]!["prefix"] = "ab3-z/";
      r.reservedPrefixFamilies.push(family("fam-two", "abc", "-z/", []));
    }, refused("FAMILY_OVERLAP", "/reservedPrefixFamilies/1")),
    changed("precedence-mismatch-before-family-conflict", (r) => (r.reservedPrefixFamilies = [family("fam-one", "walletwall.b/x", "/", [{ number: "1", prefix: "walletwall.b/x2/" }])]), refused("ASSIGNMENT_MISMATCH", "/reservedPrefixFamilies/0/assigned/0")),
  ];
}

/** TAG cases, against the shipped registry (section 7.3). */
function tagCases(): DomainVector[] {
  const t = (id: string, input: string | Uint8Array, status: string, owner: string | null): DomainVector => ({ id: `tag-${id}`, kind: "TAG", input: { hex: hexOf(input) }, expected: { status, owner } });
  const manifest = "walletwall.integrity/0.1/manifest";
  return [
    t("manifest", manifest, "REGISTERED_ACTIVE", "WWIP"),
    t("receipt", "walletwall.integrity/0.1/verification-receipt", "REGISTERED_ACTIVE", "WWIP"),
    t("merkle-leaf", "walletwall.integrity/0.1/merkle-leaf", "REGISTERED_RESERVED", "WWIP"),
    t("merkle-node", "walletwall.integrity/0.1/merkle-node", "REGISTERED_RESERVED", "WWIP"),
    t("statement", "walletwall.integrity/0.1/statement", "REGISTERED_RESERVED", "WWIP"),
    t("closed-namespace-unlisted-version", "walletwall.integrity/0.2/manifest", "UNREGISTERED", null),
    t("closed-namespace-extension", `${manifest}x`, "UNREGISTERED", null),
    t("closed-namespace-truncation", manifest.slice(0, -1), "UNREGISTERED", null),
    t("closed-namespace-prefix-itself", "walletwall.integrity/", "UNREGISTERED", null),
    t("case-differs", "WalletWall.integrity/0.1/manifest", "UNREGISTERED", null),
    t("wallprint-attestation", "walletwall.wallprint.attestation/0.1/record-publication", "DELEGATED", "WALLPRINT"),
    t("wallprint-checkpoint", "walletwall.wallprint.trust-checkpoint/0.1/registry-ledger-checkpoint", "DELEGATED", "WALLPRINT"),
    t("wallprint-governance", "walletwall.wallprint.governance-authorization/0.1/checkpoint-key-authorization", "DELEGATED", "WALLPRINT"),
    t("wallprint-prefix-itself", "walletwall.wallprint.attestation/", "UNREGISTERED", null),
    t("wallprint-unknown-namespace", "walletwall.wallprint.other/0.1/x", "UNREGISTERED", null),
    t("quantum-lab", "walletwall.quantum-lab/0.1/artifact", "DELEGATED", "QUANTUM_LAB"),
    t("quantum-lab-lookalike", "walletwall.quantum-labs/0.1/artifact", "UNREGISTERED", null),
    t("delegated-128-bytes", `walletwall.quantum-lab/${"x".repeat(105)}`, "DELEGATED", "QUANTUM_LAB"),
    t("no-namespace", "example/0.1/x", "UNREGISTERED", null),
    t("reserved-family-member-as-tag", "rv2-apd/x", "UNREGISTERED", null),
    t("empty", "", "MALFORMED_TAG", null),
    t("129-bytes", `walletwall.quantum-lab/${"x".repeat(106)}`, "MALFORMED_TAG", null),
    t("trailing-space", `${manifest} `, "MALFORMED_TAG", null),
    t("trailing-line-feed", `${manifest}\n`, "MALFORMED_TAG", null),
    t("embedded-zero-byte", Buffer.concat([Buffer.from(manifest), Buffer.from([0]), Buffer.from("x")]), "MALFORMED_TAG", null),
    t("delete-character", Buffer.concat([Buffer.from(manifest), Buffer.from([0x7f])]), "MALFORMED_TAG", null),
    t("non-ascii", Buffer.concat([Buffer.from("walletwall.integrity/0.1/caf"), Buffer.from([0xc3, 0xa9])]), "MALFORMED_TAG", null),
  ];
}

/** LEADING cases, against the shipped registry (section 5.1). */
function leadingCases(): DomainVector[] {
  const l = (id: string, input: string | Uint8Array, expected: Expected): DomainVector => ({ id: `leading-${id}`, kind: "LEADING", input: { hex: hexOf(input) }, expected });
  const m = (number: string, assignment: string): Expected => ({ relation: "MEMBER", family: "rv-apd", number, assignment });
  const PARTIAL: Expected = { relation: "PARTIAL" };
  const NONE: Expected = { relation: "NONE" };
  return [
    l("number-1", "rv1-apd/", m("1", "ASSIGNED")),
    l("number-2-with-content", "rv2-apd/ and any bytes after it", m("2", "ASSIGNED")),
    l("number-2-then-binary", Buffer.concat([Buffer.from("rv2-apd/"), Buffer.from([0xff, 0x00])]), m("2", "ASSIGNED")),
    l("number-3-unassigned", "rv3-apd/", m("3", "UNASSIGNED")),
    l("number-12-unassigned", "rv12-apd/x", m("12", "UNASSIGNED")),
    l("number-20-digits-unassigned", `rv${"1".repeat(20)}-apd/`, m("1".repeat(20), "UNASSIGNED")),
    l("number-21-digits-never", `rv${"1".repeat(21)}-apd/`, m("1".repeat(21), "NEVER_ASSIGNABLE")),
    l("number-zero-never", "rv0-apd/", m("0", "NEVER_ASSIGNABLE")),
    l("number-leading-zero-never", "rv01-apd/", m("01", "NEVER_ASSIGNABLE")),
    l("400-digits-never", `rv${"7".repeat(400)}-apd/`, m("7".repeat(400), "NEVER_ASSIGNABLE")),
    l("400-digits-without-tail", `rv${"7".repeat(400)}`, PARTIAL),
    l("empty", "", PARTIAL),
    l("head-first-byte", "r", PARTIAL),
    l("head-only", "rv", PARTIAL),
    l("head-and-digits", "rv2", PARTIAL),
    l("head-digits-and-part-of-tail", "rv2-ap", PARTIAL),
    l("without-final-slash", "rv2-apd", PARTIAL),
    l("no-digit", "rv-apd/", NONE),
    l("upper-case-head", "RV2-apd/", NONE),
    l("upper-case-tail", "rv2-APD/", NONE),
    l("byte-before-head", "xrv2-apd/", NONE),
    l("space-before-head", " rv2-apd/", NONE),
    l("other-separator", "rv2_apd/", NONE),
    l("other-tail", "rv2-apx/", NONE),
    l("other-head", "rw2-apd/", NONE),
    l("zero-byte-after-digits", Buffer.concat([Buffer.from("rv2"), Buffer.from([0])]), NONE),
    l("fullwidth-digit", Buffer.concat([Buffer.from("rv"), Buffer.from([0xef, 0xbc, 0x92]), Buffer.from("-apd/")]), NONE),
    l("json-object", '{"label":"rv2-apd/"}', NONE),
    l("colon-is-not-a-digit", "rv2:-apd/", NONE),
    l("slash-is-not-a-digit", "rv2/-apd/", NONE),
    l("l1-preimage", Buffer.concat([Buffer.from("walletwall.integrity/0.1/manifest"), Buffer.from([0]), Buffer.from("{}")]), NONE),
    l("sums-line", `${"0".repeat(128)}  rv2-apd`, NONE),
  ];
}

/**
 * TAG and LEADING cases against a registry of their own, with two families: the rules that the shipped registry, with
 * its one family, cannot exercise (the family that matched decides the assignment; a later family can match).
 */
function embeddedRegistryCases(): DomainVector[] {
  const two = hexOf(text((r) => {
    r.tags = [tag("walletwall.a/1/x")];
    r.reservedPrefixFamilies = [family("fam-one", "ab", "-z/", [member("1"), member("2")]), family("fam-two", "cd", "/q", [member("5", "cd", "/q")])];
  }));
  const l = (id: string, input: string, expected: Expected): DomainVector => ({ id: `leading-two-families-${id}`, kind: "LEADING", input: { hex: hexOf(input), registry: two }, expected });
  const t = (id: string, input: string, status: string, owner: string | null): DomainVector => ({ id: `tag-own-registry-${id}`, kind: "TAG", input: { hex: hexOf(input), registry: two }, expected: { status, owner } });
  const m = (fam: string, number: string, assignment: string): Expected => ({ relation: "MEMBER", family: fam, number, assignment });
  return [
    l("first-family-assigned", "ab2-z/", m("fam-one", "2", "ASSIGNED")),
    l("first-family-number-of-the-second", "ab5-z/", m("fam-one", "5", "UNASSIGNED")),
    l("second-family-assigned", "cd5/q", m("fam-two", "5", "ASSIGNED")),
    l("second-family-number-of-the-first", "cd1/q", m("fam-two", "1", "UNASSIGNED")),
    l("partial-of-the-second-only", "cd5/", { relation: "PARTIAL" }),
    l("prefix-of-the-second-head", "c", { relation: "PARTIAL" }),
    l("empty", "", { relation: "PARTIAL" }),
    l("neither", "ax", { relation: "NONE" }),
    l("partial-of-the-first-only", "ab2-", { relation: "PARTIAL" }),
    l("first-family-head-only", "ab", { relation: "PARTIAL" }),
    t("registered", "walletwall.a/1/x", "REGISTERED_ACTIVE", "ALPHA"),
    t("delegated", "walletwall.b/anything", "DELEGATED", "BETA"),
    t("not-in-this-registry", "walletwall.integrity/0.1/manifest", "UNREGISTERED", null),
  ];
}

export function allDomainCases(): DomainVector[] {
  return [...registryCases(), ...tagCases(), ...leadingCases(), ...embeddedRegistryCases()];
}

/** The shipped registry, admitted; throws when it is not admitted. */
export function shippedRegistry(): DomainRegistry {
  const bytes = readFileSync(DOMAIN_REGISTRY_FILE);
  if (createHash("sha512").update(bytes).digest("hex") !== DRAFT_REGISTRY_FILE_SHA512) throw new Error("the registry file is not the pinned one: update its pin in the same change, in review");
  const a = admitRegistryBytes(bytes);
  if (!a.ok) throw new Error(`the shipped registry is refused: ${a.code}`);
  return a.registry;
}

/** What the TypeScript module gives for one vector. */
export function actualForDomain(v: DomainVector, shipped: DomainRegistry): Record<string, string | null> {
  const bytes = Buffer.from(v.input.hex, "hex");
  let registry = shipped;
  if (v.input.registry !== undefined) {
    const own = admitRegistryBytes(Buffer.from(v.input.registry, "hex"));
    if (!own.ok) return { error: `the vector's own registry is refused: ${own.code}` };
    registry = own.registry;
  }
  switch (v.kind) {
    case "REGISTRY": {
      const a = admitRegistryBytes(bytes);
      return a.ok ? { verdict: "VALID" } : { verdict: "REFUSED", code: a.code, pointer: a.pointer };
    }
    case "TAG": {
      const c = checkTag(registry, bytes);
      return { status: c.status, owner: c.owner };
    }
    case "LEADING":
      return { ...classifyLeadingBytes(registry, bytes) };
  }
}

export const sameExpectation = (a: Readonly<Record<string, string | null>>, b: Readonly<Record<string, string | null>>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k) && a[k] === b[k]);

/** The closed schema of the vector file (section 8), or null. */
export function parseDomainVectorFile(value: unknown): DomainVector[] | null {
  type Obj = Record<string, unknown>;
  const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
  const keysAre = (o: Obj, keys: readonly string[]): boolean => Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
  const str = (v: unknown): v is string => typeof v === "string";
  if (!isObj(value) || !keysAre(value, ["type", "vectorsVersion", "registryVersion", "registrySha512", "vectors"])) return null;
  if (value["type"] !== DOMAIN_VECTORS_TYPE || value["vectorsVersion"] !== REGISTRY_VERSION || value["registryVersion"] !== REGISTRY_VERSION) return null;
  if (!str(value["registrySha512"]) || !isHex512(value["registrySha512"])) return null;
  const list = value["vectors"];
  if (!Array.isArray(list) || list.length === 0) return null;
  const ids = new Set<string>();
  const out: DomainVector[] = [];
  for (const v of list as unknown[]) {
    if (!isObj(v) || !keysAre(v, ["id", "kind", "input", "expected"])) return null;
    const { id, kind, input, expected } = v;
    if (!str(id) || !isId(id) || ids.has(id)) return null;
    ids.add(id);
    const isHex = (x: unknown): x is string => str(x) && x.length % 2 === 0 && /^[0-9a-f]*$/.test(x);
    const ownRegistry = isObj(input) && Object.hasOwn(input, "registry");
    if (!isObj(input) || !keysAre(input, ownRegistry ? ["hex", "registry"] : ["hex"]) || !isHex(input["hex"])) return null;
    if (ownRegistry && (kind === "REGISTRY" || !isHex(input["registry"]))) return null;
    if (!isObj(expected)) return null;
    const e = expected;
    let ok: boolean;
    if (kind === "REGISTRY") {
      ok = (keysAre(e, ["verdict"]) && e["verdict"] === "VALID")
        || (keysAre(e, ["verdict", "code", "pointer"]) && e["verdict"] === "REFUSED" && str(e["code"]) && (REGISTRY_CODES as readonly string[]).includes(e["code"]) && (e["pointer"] === null || str(e["pointer"])));
    } else if (kind === "TAG") {
      ok = keysAre(e, ["status", "owner"]) && str(e["status"]) && ["MALFORMED_TAG", "REGISTERED_ACTIVE", "REGISTERED_RESERVED", "DELEGATED", "UNREGISTERED"].includes(e["status"]) && (e["owner"] === null || str(e["owner"]));
    } else if (kind === "LEADING") {
      ok = (keysAre(e, ["relation"]) && (e["relation"] === "PARTIAL" || e["relation"] === "NONE"))
        || (keysAre(e, ["relation", "family", "number", "assignment"]) && e["relation"] === "MEMBER" && str(e["family"]) && isId(e["family"]) && str(e["number"]) && /^[0-9]+$/.test(e["number"])
          && str(e["assignment"]) && ["ASSIGNED", "UNASSIGNED", "NEVER_ASSIGNABLE"].includes(e["assignment"]));
    } else return null;
    if (!ok) return null;
    out.push({ id, kind, input: ownRegistry ? { hex: input["hex"], registry: input["registry"] as string } : { hex: input["hex"] }, expected: e as Record<string, string | null> });
  }
  return out;
}

export function buildDomainVectorFile(): { text: string; mismatches: string[] } {
  const registry = shippedRegistry();
  const mismatches: string[] = [];
  const show = (o: Readonly<Record<string, string | null>>): string => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
  const vectors = allDomainCases();
  for (const v of vectors) {
    const actual = actualForDomain(v, registry);
    if (!sameExpectation(actual, v.expected)) mismatches.push(`${v.id}: expected ${show(v.expected)}, implementation gave ${show(actual)}`);
  }
  const registrySha512 = createHash("sha512").update(readFileSync(DOMAIN_REGISTRY_FILE)).digest("hex");
  const file = { type: DOMAIN_VECTORS_TYPE, vectorsVersion: REGISTRY_VERSION, registryVersion: REGISTRY_VERSION, registrySha512, vectors };
  return { text: `${JSON.stringify(file, null, 1)}\n`, mismatches };
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { text: built, mismatches } = buildDomainVectorFile();
  for (const m of mismatches) console.error(`MISMATCH ${m}`);
  if (mismatches.length > 0) process.exit(1);
  const digest = createHash("sha512").update(built).digest("hex");
  if (process.argv.includes("--check")) {
    if (readFileSync(DOMAIN_VECTOR_FILE, "utf8") !== built) {
      console.error("conformance/wwip-domains/vectors-0.2-draft.json is out of date");
      process.exit(1);
    }
    console.log(`current: ${digest}`);
  } else {
    writeFileSync(DOMAIN_VECTOR_FILE, built);
    console.log(`wrote ${Buffer.byteLength(built)} bytes, ${(JSON.parse(built) as { vectors: unknown[] }).vectors.length} vectors, SHA-512 ${digest}`);
  }
}
