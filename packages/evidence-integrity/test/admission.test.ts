/**
 * Text decoding, Unicode, manifest admission and path rules of the pure core (T-ENC, T-UNI, T-ADM, T-PATH).
 * Expected codes and pointers are written from the specification (sections 3, 6 and 9.2).
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { admitManifestBytes, admitManifestValue } from "../src/core/manifest.ts";
import { relPathReason } from "../src/core/grammar.ts";
import { admitSumsBytes } from "../src/core/expectation.ts";
import { domainSeparatedBytes } from "../../mcp/src/preimage.ts";
import { l1Digest, sha512Hex } from "../src/node/identity.ts";
import { TAGS } from "../src/core/vocabulary.ts";
import { base, entry, manifestHex } from "./support/vector-cases.ts";

const BS = String.fromCharCode(92);
const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);
const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const admit = (v: unknown): ReturnType<typeof admitManifestBytes> => admitManifestBytes(Buffer.from(manifestHex(v), "hex"));
const err = (r: ReturnType<typeof admitManifestBytes>): { class: string; code: string; reason: string | null; pointer: string | null } => {
  assert.equal(r.ok, false, "expected a refusal");
  return (r as { error: { class: string; code: string; reason: string | null; pointer: string | null } }).error;
};
const plain = JSON.stringify(base());

describe("T-ENC text decoding (TU-1 steps 2 and 3)", () => {
  test("T-ENC-01 a manifest beginning EF BB BF: BOM_NOT_ALLOWED, class C2, pointer null", () => {
    assert.deepEqual(err(admitManifestBytes(bytes(0xef, 0xbb, 0xbf, ...text(plain)))), { class: "C2", code: "BOM_NOT_ALLOWED", reason: null, pointer: null });
  });
  for (const [id, label, b] of [
    ["T-ENC-02", "overlong C0 80", bytes(0x7b, 0xc0, 0x80, 0x7d)],
    ["T-ENC-03", "encoded surrogate ED A0 80", bytes(0x22, 0xed, 0xa0, 0x80, 0x22)],
    ["T-ENC-04", "F4 90 80 80 above U+10FFFF", bytes(0x22, 0xf4, 0x90, 0x80, 0x80, 0x22)],
    ["T-ENC-05", "truncated E2 82 at the end", bytes(0x22, 0x61, 0xe2, 0x82)],
    ["T-ENC-06", "stray continuation byte 80", bytes(0x80)],
    ["T-ENC-07", "CESU-8 pair ED A0 BD ED B8 80", bytes(0x22, 0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80, 0x22)],
    ["T-ENC-09", "UTF-16LE with the FF FE mark", bytes(0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00)],
  ] as const) {
    test(`${id} ${label}: INVALID_UTF8`, () => assert.deepEqual(err(admitManifestBytes(b)), { class: "C2", code: "INVALID_UTF8", reason: null, pointer: null }));
  }
  test("T-ENC-08 a BOM followed by ill-formed bytes: BOM_NOT_ALLOWED (first check of C2)", () => {
    assert.equal(err(admitManifestBytes(bytes(0xef, 0xbb, 0xbf, 0xc0, 0x80))).code, "BOM_NOT_ALLOWED");
  });
  test("T-ENC-10 UTF-16LE without a mark (NUL bytes): JSON_SYNTAX", () => {
    assert.deepEqual(err(admitManifestBytes(bytes(0x7b, 0x00, 0x7d, 0x00))), { class: "C3", code: "JSON_SYNTAX", reason: null, pointer: null });
  });
  test("T-ENC-11 sums file with a BOM, and with ill-formed UTF-8: class E2", () => {
    const d = "a".repeat(128);
    assert.deepEqual(admitSumsBytes(bytes(0xef, 0xbb, 0xbf, ...text(`${d}  x\n`)), "x", "POSIX"), { ok: false, error: { class: "E2", code: "BOM_NOT_ALLOWED", reason: null } });
    assert.deepEqual(admitSumsBytes(bytes(...text(`${d}  x`), 0xff, 0x0a), "x", "POSIX"), { ok: false, error: { class: "E2", code: "INVALID_UTF8", reason: null } });
  });
});

describe("T-UNI Unicode (TU-1 step 5, TU-2 to TU-4)", () => {
  const lone = (s: string): Uint8Array => text(`{"a":"${s}"}`);
  for (const [id, label, s] of [
    ["T-UNI-01", "an escaped U+D800 alone", `${BS}ud800`],
    ["T-UNI-02", "an escaped U+DC00 alone", `${BS}udc00`],
    ["T-UNI-03", "a low surrogate escape followed by a high one", `${BS}udc00${BS}ud800`],
    ["T-UNI-04", "a high surrogate escape followed by an escaped letter", `${BS}ud800${BS}u0061`],
    ["T-UNI-05", "a high surrogate escape at the end of a string", `x${BS}ud800`],
  ] as const) {
    test(`${id} ${label}: LONE_SURROGATE, class C3a, pointer null`, () => assert.deepEqual(err(admitManifestBytes(lone(s))), { class: "C3a", code: "LONE_SURROGATE", reason: null, pointer: null }));
  }
  test("T-UNI-06 an unpaired surrogate inside an unknown member name: LONE_SURROGATE (C3a precedes C5)", () => {
    assert.equal(err(admitManifestBytes(text(`{"type":"walletwall.integrity.manifest","manifestVersion":"0.1","${BS}ud800z":"1"}`))).code, "LONE_SURROGATE");
  });
  test("T-UNI-07 an unpaired surrogate early and a repeated member later: DUPLICATE_MEMBER (C3 precedes C3a)", () => {
    assert.equal(err(admitManifestBytes(text(`{"a":"${BS}ud800","b":"1","b":"2"}`))).code, "DUPLICATE_MEMBER");
  });
  test("T-UNI-08 a path spelled with the escape for a: admitted, identity equal to the plain spelling", () => {
    const p = admitManifestBytes(text(plain));
    const e = admitManifestBytes(text(plain.replace(`"a.txt"`, `"${BS}u0061.txt"`)));
    assert.ok(p.ok && e.ok);
    assert.equal(l1Digest(TAGS.manifest, e.manifest.value).digest, l1Digest(TAGS.manifest, p.manifest.value).digest);
  });
  test("T-UNI-09 a valid surrogate-pair escape inside a path: INVALID_PATH, reason CHARACTER", () => {
    assert.deepEqual(err(admitManifestBytes(text(plain.replace(`"a.txt"`, `"a${BS}ud83d${BS}ude00"`)))), { class: "C8", code: "INVALID_PATH", reason: "CHARACTER", pointer: "/files/0/path" });
  });
  test("T-UNI-10 the noncharacter U+FFFF (raw EF BF BF) inside the subject id: INVALID_ID", () => {
    const t = text(JSON.stringify(base({ subject: { kind: "RELEASE", id: `ab${String.fromCodePoint(0xffff)}` } })));
    assert.ok(Buffer.from(t).includes(Buffer.from([0xef, 0xbf, 0xbf])));
    assert.deepEqual(err(admitManifestBytes(t)), { class: "C8", code: "INVALID_ID", reason: null, pointer: "/subject/id" });
  });
  test("T-UNI-11 a non-ASCII member name at the root: UNKNOWN_MEMBER, pointer empty", () => {
    assert.deepEqual(err(admit(base({ [`n${String.fromCodePoint(0xe9)}`]: "x" }))), { class: "C5", code: "UNKNOWN_MEMBER", reason: null, pointer: "" });
  });
  test("T-UNI-13 escapes with fewer than four hex digits, non-hex digits or an unknown letter: JSON_SYNTAX", () => {
    for (const s of [`${BS}u12`, `${BS}u12g4`, `${BS}q`]) assert.equal(err(admitManifestBytes(text(`{"a":"${s}"}`))).code, "JSON_SYNTAX");
  });
  test("T-UNI-14 preimage bytes of an admitted manifest are the tag, 0x00 and the ASCII canonical text, built by domainSeparatedBytes", () => {
    const a = admitManifestBytes(text(plain));
    assert.ok(a.ok);
    const { canonical, digest } = l1Digest(TAGS.manifest, a.manifest.value);
    const byHand = Buffer.concat([Buffer.from(TAGS.manifest, "ascii"), Buffer.from([0]), Buffer.from(canonical, "ascii")]);
    assert.ok(/^[\x20-\x7e]+$/.test(canonical));
    assert.deepEqual(Buffer.from(domainSeparatedBytes(TAGS.manifest, canonical)), byHand);
    assert.equal(digest, sha512Hex(byHand));
  });
});

describe("T-ADM manifest admission (section 9.2)", () => {
  test("T-ADM-02 a manifest at every structural maximum (about 4.99 MB compact) is admitted", () => {
    const seg = (c: string, i: number): string => `${c}${i.toString().padStart(5, "0")}`.padEnd(64, c);
    const path = (i: number): string => [seg("a", i), "b".repeat(64), "c".repeat(64), "d".repeat(45)].join("/");
    const files = Array.from({ length: 10000 }, (_, i) => ({ path: path(i), bytes: "18446744073709551615", sha512: "f".repeat(128), sha256: "e".repeat(64) }));
    const value = { type: "walletwall.integrity.manifest", manifestVersion: "0.1", subject: { kind: "ASSURANCE_ARTIFACT", id: `x${"y".repeat(127)}` }, files, selfPath: ["m".repeat(64), "n".repeat(64), "o".repeat(64), "p".repeat(45)].join("/"), sidecarPaths: Array.from({ length: 8 }, (_, i) => `s${i}`.padEnd(64, "s") + "/" + "t".repeat(64) + "/" + "u".repeat(64) + "/" + "v".repeat(45)) };
    const t = text(JSON.stringify(value));
    assert.ok(t.length > 4_900_000 && t.length < 8_388_608, `size ${t.length}`);
    const r = admitManifestBytes(t);
    assert.ok(r.ok, JSON.stringify(r.ok ? null : r.error));
  });
  test("T-ADM-03 one manifest per code of classes C4 to C9: exactly that code and its pointer", () => {
    const cases: [unknown, string, string, string, string | null][] = [
      [[], "C4", "NOT_AN_OBJECT", "", null],
      [{ manifestVersion: "0.1" }, "C4", "WRONG_TYPE", "/type", null],
      [{ type: "walletwall.integrity.manifest" }, "C4", "UNSUPPORTED_VERSION", "/manifestVersion", null],
      [base({ x: "1" }), "C5", "UNKNOWN_MEMBER", "", null],
      [{ type: "walletwall.integrity.manifest", manifestVersion: "0.1", files: [] }, "C5", "MISSING_MEMBER", "/subject", null],
      [base({ selfPath: 1 }), "C5", "NUMBER_NOT_ALLOWED", "/selfPath", null],
      [base({ sidecarPaths: "s" }), "C5", "WRONG_JSON_TYPE", "/sidecarPaths", null],
      [base({ files: [] }), "C6", "FILES_EMPTY", "/files", null],
      [base({ files: Array(10001).fill(0) }), "C6", "TOO_MANY_FILES", "/files", null],
      [base({ sidecarPaths: [] }), "C6", "SIDECARS_EMPTY", "/sidecarPaths", null],
      [base({ sidecarPaths: Array(9).fill("s") }), "C6", "TOO_MANY_SIDECARS", "/sidecarPaths", null],
      [base({ files: [entry("a", { md5: "x" })] }), "C7", "UNKNOWN_MEMBER", "/files/0", null],
      [base({ subject: { kind: "RELEASE" } }), "C7", "MISSING_MEMBER", "/subject/id", null],
      [base({ sidecarPaths: [2] }), "C7", "NUMBER_NOT_ALLOWED", "/sidecarPaths/0", null],
      [base({ files: [entry("a", { sha256: true })] }), "C7", "WRONG_JSON_TYPE", "/files/0/sha256", null],
      [base({ subject: { kind: "OTHER", id: "abc" } }), "C8", "INVALID_KIND", "/subject/kind", null],
      [base({ subject: { kind: "RELEASE", id: "-ab" } }), "C8", "INVALID_ID", "/subject/id", null],
      [base({ files: [entry("a/")] }), "C8", "INVALID_PATH", "/files/0/path", "EMPTY_SEGMENT"],
      [base({ files: [entry("a", { bytes: "1.0" })] }), "C8", "INVALID_DECIMAL", "/files/0/bytes", null],
      [base({ files: [entry("a", { bytes: "99999999999999999999" })] }), "C8", "DECIMAL_OUT_OF_RANGE", "/files/0/bytes", null],
      [base({ files: [entry("a", { sha512: "z".repeat(128) })] }), "C8", "INVALID_HEX", "/files/0/sha512", null],
      [base({ files: [entry("b"), entry("a")] }), "C9", "NOT_SORTED", "/files/1", null],
      [base({ files: [entry("a"), entry("a")] }), "C9", "DUPLICATE_PATH", "/files/1", null],
      [base({ files: [entry("B"), entry("b")] }), "C9", "CASE_FOLD_COLLISION", "/files/1", null],
      [base({ files: [entry("a"), entry("a/b")] }), "C9", "PATH_PREFIX_CONFLICT", "/files/1", null],
      [base({ selfPath: "a.txt" }), "C9", "SELF_PATH_CONFLICT", "/selfPath", null],
      [base({ sidecarPaths: ["a.txt"] }), "C9", "SIDECAR_CONFLICT", "/sidecarPaths/0", null],
    ];
    for (const [value, cls, code, pointer, reason] of cases) assert.deepEqual(err(admit(value)), { class: cls, code, reason, pointer }, `${code}`);
  });
  test("T-ADM-04 defects in several classes: only the first class's code (Y13)", () => {
    assert.equal(err(admit(base({ files: [], extra: "1", subject: { kind: "x", id: "y" } }))).code, "UNKNOWN_MEMBER");
    assert.equal(err(admit(base({ files: [entry("-a", { extra: "1" })] }))).class, "C7");
  });
  test("T-ADM-05 inside one class, a later code at an earlier position loses to an earlier code at a later position (Y14)", () => {
    assert.deepEqual(err(admit(base({ files: [entry("a", { bytes: "x" }), entry("-b")] }))), { class: "C8", code: "INVALID_PATH", reason: "LEADING_HYPHEN", pointer: "/files/1/path" });
    assert.deepEqual(err(admit(base({ subject: { kind: true, id: "abc" }, files: [entry("a", { bytes: 5 })] }))), { class: "C7", code: "NUMBER_NOT_ALLOWED", reason: null, pointer: "/files/0/bytes" });
  });
  test("T-ADM-06 unknown members at the root and inside an entry: pointer of the containing object; the name appears nowhere", () => {
    const name = "zz-distinctive-member-name";
    const r1 = err(admit(base({ [name]: "x" })));
    const r2 = err(admit(base({ files: [entry("a", { [name]: "x" })] })));
    assert.equal(r1.pointer, "");
    assert.equal(r2.pointer, "/files/0");
    assert.ok(!JSON.stringify([r1, r2]).includes(name));
  });
  test("T-ADM-07 each C9 code is reachable with the pointer of section 6.2", () => {
    assert.equal(err(admit(base({ sidecarPaths: ["b", "a"] }))).pointer, "/sidecarPaths/1");
    assert.equal(err(admit(base({ files: [entry("a/b")], selfPath: "a" }))).code, "PATH_PREFIX_CONFLICT");
    assert.equal(err(admit(base({ files: [entry("a/b")], selfPath: "a" }))).pointer, "/selfPath");
    assert.equal(err(admit(base({ files: [entry("x")], sidecarPaths: ["X"] }))).code, "CASE_FOLD_COLLISION");
    assert.equal(err(admit(base({ files: [entry("x")], sidecarPaths: ["a", "x"] }))).pointer, "/sidecarPaths/1");
  });
  test("T-ADM-08 errors of classes C2 to C3a have a null pointer", () => {
    for (const t of [bytes(0xc0), text("{"), text(`{"a":"${BS}ud800"}`)]) assert.equal(err(admitManifestBytes(t)).pointer, null);
  });
  test("T-ADM-09 numbers as a root member, a nested member and an array element: NUMBER_NOT_ALLOWED before WRONG_JSON_TYPE", () => {
    assert.equal(err(admit(base({ selfPath: 1, sidecarPaths: "x" }))).code, "NUMBER_NOT_ALLOWED");
    assert.equal(err(admit(base({ subject: { kind: null, id: 1 } }))).pointer, "/subject/id");
    assert.equal(err(admit(base({ files: [true, 1] }))).pointer, "/files/1");
  });
  test("T-ADM-11 type absent, not a string or another value; manifestVersion absent or another value", () => {
    for (const v of [{}, { type: 1 }, { type: "walletwall.integrity.manifestX" }]) assert.equal(err(admit({ ...v, manifestVersion: "0.1" })).code, "WRONG_TYPE");
    for (const mv of [undefined, "0.10", 0.1]) assert.equal(err(admit({ type: "walletwall.integrity.manifest", ...(mv === undefined ? {} : { manifestVersion: mv }) })).code, "UNSUPPORTED_VERSION");
  });
  test("T-ADM-12 10,000 and 10,001 entries; 0 entries; 8 and 9 sidecars; an empty sidecar array", () => {
    const files = (n: number): unknown[] => Array.from({ length: n }, (_, i) => entry(`f${i.toString().padStart(5, "0")}`));
    assert.ok(admitManifestValue(base({ files: files(10000) })).ok);
    assert.equal(err(admit(base({ files: files(10001) }))).code, "TOO_MANY_FILES");
    assert.equal(err(admit(base({ files: [] }))).code, "FILES_EMPTY");
    assert.ok(admitManifestValue(base({ sidecarPaths: ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7"] })).ok);
    assert.equal(err(admit(base({ sidecarPaths: ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8"] }))).code, "TOO_MANY_SIDECARS");
    assert.equal(err(admit(base({ sidecarPaths: [] }))).code, "SIDECARS_EMPTY");
  });
  test("T-ADM-13 an unknown digest member such as sha3_512: UNKNOWN_MEMBER (X09); no other algorithm is tried", () => {
    assert.deepEqual(err(admit(base({ files: [{ path: "a", bytes: "1", sha3_512: "a".repeat(128) }] }))), { class: "C7", code: "UNKNOWN_MEMBER", reason: null, pointer: "/files/0" });
  });
  test("T-ADM-14 bytes 2^64 - 1 admitted; 2^64 DECIMAL_OUT_OF_RANGE; a leading zero, a sign or empty INVALID_DECIMAL", () => {
    assert.ok(admitManifestValue(base({ files: [entry("a", { bytes: "18446744073709551615" })] })).ok);
    assert.equal(err(admit(base({ files: [entry("a", { bytes: "18446744073709551616" })] }))).code, "DECIMAL_OUT_OF_RANGE");
    for (const b of ["01", "-1", "+1", "", " 1", "1e3"]) assert.equal(err(admit(base({ files: [entry("a", { bytes: b })] }))).code, "INVALID_DECIMAL", b);
  });
  test("T-ADM-15 upper-case hex, a 0x prefix, wrong lengths in sha512 and sha256: INVALID_HEX", () => {
    const d = "ab".repeat(64);
    for (const [k, v] of [["sha512", d.toUpperCase()], ["sha512", `0x${d.slice(2)}`], ["sha512", d.slice(2)], ["sha256", d], ["sha256", "AB".repeat(32)]] as const) {
      assert.equal(err(admit(base({ files: [entry("a", { [k]: v })] }))).code, "INVALID_HEX");
    }
  });
});

describe("T-PATH path grammar and set rules (sections 6.1, 6.2)", () => {
  test("T-PATH-01 64- and 65-byte segments, 240- and 241-byte paths, 16 and 17 segments", () => {
    assert.equal(relPathReason("s".repeat(64)), null);
    assert.equal(relPathReason("s".repeat(65)), "SEGMENT_TOO_LONG");
    const p240 = `${"p".repeat(60)}/${"q".repeat(60)}/${"r".repeat(60)}/${"s".repeat(57)}`;
    assert.equal(p240.length, 240);
    assert.equal(relPathReason(p240), null);
    assert.equal(relPathReason(`${p240}s`), "PATH_TOO_LONG");
    assert.equal(relPathReason(Array(16).fill("d").join("/")), null);
    assert.equal(relPathReason(Array(17).fill("d").join("/")), "TOO_MANY_SEGMENTS");
  });
  test("T-PATH-02 reserved stems in several cases and with extensions", () => {
    for (const p of ["nul", "Con.txt", "com9.log", "LPT0", "x/aux", "AuX.tar.gz", "prn"]) assert.equal(relPathReason(p), "RESERVED_NAME", p);
    for (const p of ["com10", "conx", "x.con", "lpt"]) assert.equal(relPathReason(p), null, p);
  });
  test("T-PATH-03 trailing dot, leading hyphen, '.', '..', empty segment, a character outside the alphabet", () => {
    assert.equal(relPathReason("a."), "TRAILING_DOT");
    assert.equal(relPathReason("-a"), "LEADING_HYPHEN");
    assert.equal(relPathReason("."), "DOT_SEGMENT");
    assert.equal(relPathReason("a/.."), "DOT_SEGMENT");
    assert.equal(relPathReason("a//b"), "EMPTY_SEGMENT");
    assert.equal(relPathReason(""), "EMPTY_SEGMENT");
    for (const c of [" ", ":", BS, "~", "$", String.fromCodePoint(0xe9), "*"]) assert.equal(relPathReason(`a${c}b`), "CHARACTER", c);
  });
  test("T-PATH-04 one path with several defects: the first reason in A-ORDER-5 order", () => {
    assert.equal(relPathReason("-a./b c/" + "x".repeat(70)), "TRAILING_DOT");
    assert.equal(relPathReason("a//-b"), "EMPTY_SEGMENT");
    assert.equal(relPathReason("-x/" + "y".repeat(65)), "LEADING_HYPHEN");
    assert.equal(relPathReason("con/" + "y".repeat(65)), "SEGMENT_TOO_LONG");
  });
  test("T-PATH-05 case-fold collisions, including prefix collisions such as Docs/x beside docs/y", () => {
    assert.equal(err(admit(base({ files: [entry("Docs/x"), entry("docs/y")] }))).code, "CASE_FOLD_COLLISION");
    assert.equal(err(admit(base({ files: [entry("a/B/c"), entry("a/b/d")] }))).code, "CASE_FOLD_COLLISION");
    assert.equal(err(admit(base({ files: [entry("A.txt")], selfPath: "a.txt" }))).code, "CASE_FOLD_COLLISION");
    assert.ok(admitManifestValue(base({ files: [entry("a/b"), entry("a/c")] })).ok);
  });
});
