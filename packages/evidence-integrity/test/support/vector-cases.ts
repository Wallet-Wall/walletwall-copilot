/**
 * The conformance vector cases of WWIP 0.1, written by hand (L6). Inputs are exact bytes; expected refusals (class, code,
 * reason, pointer) are written here from the specification, never computed by the implementation. Digests that no
 * publication covers (padding-boundary lengths, manifest identities, canonical forms of manifests) are computed when the
 * file is generated and confirmed independently: by operating-system hash tools, by the Python confirmer
 * (conformance/wwip-python/), and by the preimage test that rebuilds `tag || 0x00 || canonical` by hand. The L0 values
 * of FIPS 180-2 Appendix C and the key order of RFC 8785 section 3.2.3 are published known answers, copied here.
 */

import { createHash } from "node:crypto";

export type Expected = Record<string, string | null>;
export interface Case {
  readonly id: string;
  readonly kind: "L0" | "JCS" | "MANIFEST" | "EXPECTATION_ARGUMENT" | "SUMS_FILE" | "PATHREF";
  readonly input: Record<string, string>;
  /** A hand-written expectation, or "COMPUTE" for a digest the generator computes and the confirmers check. */
  readonly expected: Expected | "COMPUTE";
}

const hex = (s: string | Uint8Array): string => Buffer.from(typeof s === "string" ? Buffer.from(s, "utf8") : s).toString("hex");
const bytesHex = (...b: number[]): string => Buffer.from(b).toString("hex");
const BS = String.fromCharCode(92);
const sha = (alg: "sha512" | "sha256", s: string): string => createHash(alg).update(s).digest("hex");
const D512 = sha("sha512", "wwip vector content");
const D256 = sha("sha256", "wwip vector content");

/** FIPS 180-2 Appendix C, SHA-512 examples (published known answers). */
export const NIST = {
  empty: "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e",
  abc: "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
  m448: "204a8fc6dda82f0a0ced7beb8e08a41657c16ef468b228a8279be331a703c33596fd15c13b1b07f9aa1d3bea57789ca031ad85c7a71dd70354ec631238ca3445",
  m896: "8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb6889018501d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909",
  millionA: "e718483d0ce769644e2e42c7bc15b4638e1f98b13b2044285632a803afa973ebde0ff244877ea60a4cb0432ce577c31beb009c5c2c49aa2e4eadb217ad8cc09b",
} as const;
export const M448 = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
export const M896 = "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu";

/** A manifest text from a value (2-space indented, as a producer might write it), as hex. */
export function manifestHex(value: unknown, compact = false): string {
  return hex(`${compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)}\n`);
}
export const entry = (path: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ path, bytes: "19", sha512: D512, ...extra });
export const base = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: "walletwall.integrity.manifest", manifestVersion: "0.1", subject: { kind: "RELEASE", id: "vector-1" }, files: [entry("a.txt")], ...extra,
});
const refused = (cls: string, code: string, pointer: string | null, reason: string | null = null): Expected => ({ admission: "REFUSED", class: cls, code, reason, pointer });
const m = (id: string, value: unknown, expected: Expected | "COMPUTE", compact = false): Case => ({ id, kind: "MANIFEST", input: { hex: manifestHex(value, compact) }, expected });
const mText = (id: string, text: string | Uint8Array, expected: Expected | "COMPUTE"): Case => ({ id, kind: "MANIFEST", input: { hex: hex(text) }, expected });

function l0Cases(): Case[] {
  const rep = (id: string, h: string, n: number, digest: string): Case => ({ id, kind: "L0", input: { hex: h, repeat: n.toString() }, expected: digest === "COMPUTE" ? "COMPUTE" : { digest } });
  return [
    rep("l0-nist-empty", "", 1, NIST.empty),
    rep("l0-nist-abc", hex("abc"), 1, NIST.abc),
    rep("l0-nist-448", hex(M448), 1, NIST.m448),
    rep("l0-nist-896", hex(M896), 1, NIST.m896),
    rep("l0-nist-million-a", hex("a"), 1000000, NIST.millionA),
    ...[111, 112, 127, 128, 239, 240].map((n) => rep(`l0-length-${n}`, hex("a"), n, "COMPUTE")),
    rep("l0-pair-lf", hex("line\n"), 1, "COMPUTE"),
    rep("l0-pair-crlf", hex("line\r\n"), 1, "COMPUTE"),
    rep("l0-pair-no-bom", hex("text"), 1, "COMPUTE"),
    rep("l0-pair-bom", bytesHex(0xef, 0xbb, 0xbf) + hex("text"), 1, "COMPUTE"),
  ];
}

function jcsCases(): Case[] {
  const j = (id: string, input: string | Uint8Array, canonical: string | null, refused: "NOT_JSON" | "NOT_JCS" | null = null): Case => ({
    id, kind: "JCS", input: { hex: hex(input) }, expected: refused !== null ? { refused } : { canonical: hex(canonical!) },
  });
  const u = (cp: number): string => String.fromCodePoint(cp);
  // RFC 8785 section 3.2.3: members are ordered by UTF-16 code units. Keys of the published example, in the
  // published sorted order: CR, "1", U+0080, U+00F6, U+20AC, U+1F600, U+FB33.
  const rfcIn = `{"${BS}u20ac":"Euro Sign","${BS}r":"Carriage Return","${BS}ufb33":"Hebrew Letter Dalet With Dagesh","1":"One","${BS}ud83d${BS}ude00":"Emoji: Grinning Face","${BS}u0080":"Control","${BS}u00f6":"Latin Small Letter O With Diaeresis"}`;
  const rfcOut = `{"${BS}r":"Carriage Return","1":"One","${u(0x80)}":"Control","${u(0xf6)}":"Latin Small Letter O With Diaeresis","${u(0x20ac)}":"Euro Sign","${u(0x1f600)}":"Emoji: Grinning Face","${u(0xfb33)}":"Hebrew Letter Dalet With Dagesh"}`;
  return [
    j("jcs-rfc8785-key-order", rfcIn, rfcOut),
    j("jcs-whitespace-and-order", ` { "b" : "2" ,\n "a" : "1" } `, `{"a":"1","b":"2"}`),
    j("jcs-ascii-case-order", `{"a":"x","B":"y","A":"z"}`, `{"A":"z","B":"y","a":"x"}`),
    j("jcs-escapes", `"${BS}u0000${BS}u001f${BS}"${BS}${BS}${BS}/${BS}b${BS}f${BS}n${BS}r${BS}t${BS}u007f"`, `"${BS}u0000${BS}u001f${BS}"${BS}${BS}/${BS}b${BS}f${BS}n${BS}r${BS}t${u(0x7f)}"`),
    j("jcs-line-separators-raw", `"${BS}u2028${BS}u2029"`, `"${u(0x2028)}${u(0x2029)}"`),
    j("jcs-supplementary-escape", `"${BS}ud83d${BS}ude00"`, `"${u(0x1f600)}"`),
    j("jcs-literals-and-nesting", `{"z":[true,false,null,{},[]],"y":{"x":[]}}`, `{"y":{"x":[]},"z":[true,false,null,{},[]]}`),
    j("jcs-noncharacter-admitted", `"${BS}uffff"`, `"${u(0xffff)}"`),
    j("jcs-number-refused", `{"a":1}`, null, "NOT_JCS"),
    j("jcs-lone-surrogate-refused", `"${BS}ud800"`, null, "NOT_JCS"),
    j("jcs-trailing-comma", `{"a":"1",}`, null, "NOT_JSON"),
    j("jcs-duplicate-member", `{"a":"1","${BS}u0061":"2"}`, null, "NOT_JSON"),
    j("jcs-bom", Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from(`"a"`)]), null, "NOT_JSON"),
    j("jcs-invalid-utf8", Uint8Array.from([0x22, 0xc0, 0x80, 0x22]), null, "NOT_JSON"),
  ];
}

function manifestCases(): Case[] {
  // C6 counts before C7 inspects any element, so a count boundary needs no valid entries: 10,000 elements pass C6 (and then
  // fail C7), 10,001 fail it. The admitted 10,000-entry manifest is a unit test, kept out of this file for its size.
  const elements = (n: number): unknown[] => Array.from({ length: n }, () => 0);
  const sidecars = (n: number): string[] => Array.from({ length: n }, (_, i) => `s${i}.sig`);
  const BOM = [0xef, 0xbb, 0xbf];
  const plain = `${JSON.stringify(base())}\n`;
  return [
    // Admitted.
    m("manifest-minimal", base(), "COMPUTE"),
    m("manifest-full", base({ subject: { kind: "EVIDENCE_PACKAGE", id: "pkg.2026-12_a" }, files: [entry("a.txt", { sha256: D256 }), entry("docs/b.txt")], selfPath: "MANIFEST.json", sidecarPaths: ["MANIFEST.json.sha512", "z.sig"] }), "COMPUTE"),
    m("manifest-kinds-dataset", base({ subject: { kind: "DATASET_EXPORT", id: "abc" } }), "COMPUTE"),
    mText("manifest-escape-equivalent", plain.replace(`"a.txt"`, `"${BS}u0061.txt"`), "COMPUTE"),
    mText("manifest-escape-plain", plain, "COMPUTE"),
    m("c6-boundary-ten-thousand", base({ files: elements(10000) }), refused("C7", "NUMBER_NOT_ALLOWED", "/files/0"), true),
    m("manifest-eight-sidecars", base({ sidecarPaths: sidecars(8) }), "COMPUTE"),
    m("manifest-max-decimal", base({ files: [entry("a.txt", { bytes: "18446744073709551615" })] }), "COMPUTE"),
    // C2 and C3.
    mText("c2-bom", Uint8Array.from([...BOM, ...Buffer.from(plain)]), refused("C2", "BOM_NOT_ALLOWED", null)),
    mText("c2-overlong", Uint8Array.from([0x7b, 0xc0, 0x80, 0x7d]), refused("C2", "INVALID_UTF8", null)),
    mText("c2-encoded-surrogate", Uint8Array.from([0x22, 0xed, 0xa0, 0x80, 0x22]), refused("C2", "INVALID_UTF8", null)),
    mText("c2-above-max-code-point", Uint8Array.from([0x22, 0xf4, 0x90, 0x80, 0x80, 0x22]), refused("C2", "INVALID_UTF8", null)),
    mText("c2-truncated", Uint8Array.from([0x22, 0x61, 0xe2, 0x82]), refused("C2", "INVALID_UTF8", null)),
    mText("c2-stray-continuation", Uint8Array.from([0x80, 0x7b, 0x7d]), refused("C2", "INVALID_UTF8", null)),
    mText("c2-cesu8-pair", Uint8Array.from([0x22, 0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80, 0x22]), refused("C2", "INVALID_UTF8", null)),
    mText("c2-bom-then-invalid", Uint8Array.from([...BOM, 0xc0, 0x80]), refused("C2", "BOM_NOT_ALLOWED", null)),
    mText("c2-utf16le-with-mark", Uint8Array.from([0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00]), refused("C2", "INVALID_UTF8", null)),
    mText("c3-utf16le-without-mark", Uint8Array.from([0x7b, 0x00, 0x7d, 0x00]), refused("C3", "JSON_SYNTAX", null)),
    mText("c3-trailing-comma", `{"type":"x",}`, refused("C3", "JSON_SYNTAX", null)),
    mText("c3-comment", `{"type":"x"} // c`, refused("C3", "JSON_SYNTAX", null)),
    mText("c3-leading-zero", `{"a":01}`, refused("C3", "JSON_SYNTAX", null)),
    mText("c3-short-escape", `{"a":"${BS}u12"}`, refused("C3", "JSON_SYNTAX", null)),
    mText("c3-unknown-escape", `{"a":"${BS}x"}`, refused("C3", "JSON_SYNTAX", null)),
    mText("c3-duplicate-after-escape", `{"type":"a","${BS}u0074ype":"b"}`, refused("C3", "DUPLICATE_MEMBER", null)),
    mText("c3-too-deep", `{"files":[{"path":["x"]}]}`, refused("C3", "NESTING_TOO_DEEP", null)),
    mText("c3-duplicate-before-surrogate", `{"a":"${BS}ud800","b":"1","b":"2"}`, refused("C3", "DUPLICATE_MEMBER", null)),
    // C3a.
    mText("c3a-high-alone", `{"a":"${BS}ud800"}`, refused("C3a", "LONE_SURROGATE", null)),
    mText("c3a-low-alone", `{"a":"${BS}udc00"}`, refused("C3a", "LONE_SURROGATE", null)),
    mText("c3a-low-then-high", `{"a":"${BS}udc00${BS}ud800"}`, refused("C3a", "LONE_SURROGATE", null)),
    mText("c3a-high-then-letter", `{"a":"${BS}ud800${BS}u0061"}`, refused("C3a", "LONE_SURROGATE", null)),
    mText("c3a-high-at-end", `{"a":"x${BS}ud800"}`, refused("C3a", "LONE_SURROGATE", null)),
    mText("c3a-in-unknown-member-name", `{"type":"walletwall.integrity.manifest","manifestVersion":"0.1","${BS}ud800x":"1"}`, refused("C3a", "LONE_SURROGATE", null)),
    // C4.
    mText("c4-array", `[]`, refused("C4", "NOT_AN_OBJECT", "")),
    mText("c4-string", `"x"`, refused("C4", "NOT_AN_OBJECT", "")),
    m("c4-type-absent", { manifestVersion: "0.1" }, refused("C4", "WRONG_TYPE", "/type")),
    m("c4-type-not-string", { type: 7, manifestVersion: "0.1" }, refused("C4", "WRONG_TYPE", "/type")),
    m("c4-type-other", base({ type: "walletwall.integrity.receipt" }), refused("C4", "WRONG_TYPE", "/type")),
    m("c4-version-absent", { type: "walletwall.integrity.manifest" }, refused("C4", "UNSUPPORTED_VERSION", "/manifestVersion")),
    m("c4-version-other", base({ manifestVersion: "0.2" }), refused("C4", "UNSUPPORTED_VERSION", "/manifestVersion")),
    // C5.
    m("c5-unknown-member", base({ "zz-distinctive-name": "x" }), refused("C5", "UNKNOWN_MEMBER", "")),
    m("c5-non-ascii-member", base({ [`na${String.fromCodePoint(0xe9)}`]: "x" }), refused("C5", "UNKNOWN_MEMBER", "")),
    m("c5-missing-subject", { type: "walletwall.integrity.manifest", manifestVersion: "0.1", files: [entry("a.txt")] }, refused("C5", "MISSING_MEMBER", "/subject")),
    m("c5-missing-files", { type: "walletwall.integrity.manifest", manifestVersion: "0.1", subject: { kind: "RELEASE", id: "abc" } }, refused("C5", "MISSING_MEMBER", "/files")),
    m("c5-number-root-member", base({ files: 3 }), refused("C5", "NUMBER_NOT_ALLOWED", "/files")),
    m("c5-number-before-type", base({ subject: "x", selfPath: 4 }), refused("C5", "NUMBER_NOT_ALLOWED", "/selfPath")),
    m("c5-wrong-type-files", base({ files: {} }), refused("C5", "WRONG_JSON_TYPE", "/files")),
    m("c5-wrong-type-selfpath-null", base({ selfPath: null }), refused("C5", "WRONG_JSON_TYPE", "/selfPath")),
    m("c5-unknown-before-missing", { type: "walletwall.integrity.manifest", manifestVersion: "0.1", extra: "1" }, refused("C5", "UNKNOWN_MEMBER", "")),
    // C6.
    m("c6-files-empty", base({ files: [] }), refused("C6", "FILES_EMPTY", "/files")),
    m("c6-too-many-files", base({ files: elements(10001) }), refused("C6", "TOO_MANY_FILES", "/files"), true),
    m("c6-sidecars-empty", base({ sidecarPaths: [] }), refused("C6", "SIDECARS_EMPTY", "/sidecarPaths")),
    m("c6-too-many-sidecars", base({ sidecarPaths: sidecars(9) }), refused("C6", "TOO_MANY_SIDECARS", "/sidecarPaths")),
    // C7.
    m("c7-unknown-in-entry", base({ files: [entry("a.txt", { sha3_512: D512 })] }), refused("C7", "UNKNOWN_MEMBER", "/files/0")),
    m("c7-unknown-in-subject", base({ subject: { kind: "RELEASE", id: "abc", zz: "1" } }), refused("C7", "UNKNOWN_MEMBER", "/subject")),
    m("c7-missing-kind", base({ subject: { id: "abc" } }), refused("C7", "MISSING_MEMBER", "/subject/kind")),
    m("c7-missing-sha512", base({ files: [{ path: "a.txt", bytes: "1" }] }), refused("C7", "MISSING_MEMBER", "/files/0/sha512")),
    m("c7-number-element", base({ files: [entry("a.txt"), 5] }), refused("C7", "NUMBER_NOT_ALLOWED", "/files/1")),
    m("c7-number-member", base({ files: [entry("a.txt", { bytes: 19 })] }), refused("C7", "NUMBER_NOT_ALLOWED", "/files/0/bytes")),
    m("c7-number-sidecar", base({ sidecarPaths: [1] }), refused("C7", "NUMBER_NOT_ALLOWED", "/sidecarPaths/0")),
    m("c7-number-before-wrong-type", base({ subject: { kind: true, id: "abc" }, files: [entry("a.txt", { bytes: 19 })] }), refused("C7", "NUMBER_NOT_ALLOWED", "/files/0/bytes")),
    m("c7-wrong-type-element", base({ files: ["a.txt"] }), refused("C7", "WRONG_JSON_TYPE", "/files/0")),
    m("c7-wrong-type-kind", base({ subject: { kind: null, id: "abc" } }), refused("C7", "WRONG_JSON_TYPE", "/subject/kind")),
    m("c7-wrong-type-element-not-inspected", base({ files: [[1]] }), refused("C7", "WRONG_JSON_TYPE", "/files/0")),
    m("c7-wrong-type-sidecar-object", base({ sidecarPaths: [{ x: "1" }] }), refused("C7", "WRONG_JSON_TYPE", "/sidecarPaths/0")),
    m("c7-wrong-type-kind-object", base({ subject: { kind: { y: 2 }, id: "abc" } }), refused("C7", "WRONG_JSON_TYPE", "/subject/kind")),
    // C8.
    m("c8-invalid-kind", base({ subject: { kind: "release", id: "abc" } }), refused("C8", "INVALID_KIND", "/subject/kind")),
    m("c8-invalid-id", base({ subject: { kind: "RELEASE", id: "AB" } }), refused("C8", "INVALID_ID", "/subject/id")),
    m("c8-id-noncharacter", base({ subject: { kind: "RELEASE", id: `ab${String.fromCodePoint(0xffff)}` } }), refused("C8", "INVALID_ID", "/subject/id")),
    m("c8-path-empty-segment", base({ files: [entry("a//b")] }), refused("C8", "INVALID_PATH", "/files/0/path", "EMPTY_SEGMENT")),
    m("c8-path-dot-segment", base({ files: [entry("a/../b")] }), refused("C8", "INVALID_PATH", "/files/0/path", "DOT_SEGMENT")),
    m("c8-path-trailing-dot", base({ files: [entry("a.")] }), refused("C8", "INVALID_PATH", "/files/0/path", "TRAILING_DOT")),
    m("c8-path-leading-hyphen", base({ files: [entry("-a")] }), refused("C8", "INVALID_PATH", "/files/0/path", "LEADING_HYPHEN")),
    m("c8-path-character", base({ files: [entry("a b")] }), refused("C8", "INVALID_PATH", "/files/0/path", "CHARACTER")),
    m("c8-path-surrogate-pair", base({ files: [entry(`a${String.fromCodePoint(0x1f600)}`)] }), refused("C8", "INVALID_PATH", "/files/0/path", "CHARACTER")),
    m("c8-path-segment-64", base({ files: [entry("s".repeat(64))] }), "COMPUTE"),
    m("c8-path-segment-65", base({ files: [entry("s".repeat(65))] }), refused("C8", "INVALID_PATH", "/files/0/path", "SEGMENT_TOO_LONG")),
    m("c8-path-16-segments", base({ files: [entry(Array(16).fill("d").join("/"))] }), "COMPUTE"),
    m("c8-path-17-segments", base({ files: [entry(Array(17).fill("d").join("/"))] }), refused("C8", "INVALID_PATH", "/files/0/path", "TOO_MANY_SEGMENTS")),
    m("c8-path-240-bytes", base({ files: [entry(`${"p".repeat(60)}/${"q".repeat(60)}/${"r".repeat(60)}/${"s".repeat(57)}`)] }), "COMPUTE"),
    m("c8-path-241-bytes", base({ files: [entry(`${"p".repeat(60)}/${"q".repeat(60)}/${"r".repeat(60)}/${"s".repeat(58)}`)] }), refused("C8", "INVALID_PATH", "/files/0/path", "PATH_TOO_LONG")),
    m("c8-path-reserved-nul", base({ files: [entry("nul")] }), refused("C8", "INVALID_PATH", "/files/0/path", "RESERVED_NAME")),
    m("c8-path-reserved-con-ext", base({ files: [entry("x/Con.txt")] }), refused("C8", "INVALID_PATH", "/files/0/path", "RESERVED_NAME")),
    m("c8-path-reserved-com9", base({ files: [entry("com9.log")] }), refused("C8", "INVALID_PATH", "/files/0/path", "RESERVED_NAME")),
    m("c8-path-reserved-lpt0", base({ files: [entry("LPT0")] }), refused("C8", "INVALID_PATH", "/files/0/path", "RESERVED_NAME")),
    m("c8-path-not-reserved-com10", base({ files: [entry("com10")] }), "COMPUTE"),
    m("c8-path-first-reason", base({ files: [entry("-a./b c/" + "x".repeat(70))] }), refused("C8", "INVALID_PATH", "/files/0/path", "TRAILING_DOT")),
    m("c8-selfpath-invalid", base({ selfPath: "a\\b" }), refused("C8", "INVALID_PATH", "/selfPath", "CHARACTER")),
    m("c8-sidecar-invalid", base({ sidecarPaths: [".."] }), refused("C8", "INVALID_PATH", "/sidecarPaths/0", "DOT_SEGMENT")),
    m("c8-decimal-leading-zero", base({ files: [entry("a.txt", { bytes: "019" })] }), refused("C8", "INVALID_DECIMAL", "/files/0/bytes")),
    m("c8-decimal-sign", base({ files: [entry("a.txt", { bytes: "+1" })] }), refused("C8", "INVALID_DECIMAL", "/files/0/bytes")),
    m("c8-decimal-empty", base({ files: [entry("a.txt", { bytes: "" })] }), refused("C8", "INVALID_DECIMAL", "/files/0/bytes")),
    m("c8-decimal-out-of-range", base({ files: [entry("a.txt", { bytes: "18446744073709551616" })] }), refused("C8", "DECIMAL_OUT_OF_RANGE", "/files/0/bytes")),
    m("c8-decimal-21-digits", base({ files: [entry("a.txt", { bytes: "100000000000000000000" })] }), refused("C8", "INVALID_DECIMAL", "/files/0/bytes")),
    m("c8-path-reason-across-segments", base({ files: [entry("-a/b.")] }), refused("C8", "INVALID_PATH", "/files/0/path", "TRAILING_DOT")),
    m("c8-hex-upper", base({ files: [entry("a.txt", { sha512: D512.toUpperCase() })] }), refused("C8", "INVALID_HEX", "/files/0/sha512")),
    m("c8-hex-0x", base({ files: [entry("a.txt", { sha512: `0x${D512.slice(2)}` })] }), refused("C8", "INVALID_HEX", "/files/0/sha512")),
    m("c8-hex-sha256-as-sha512", base({ files: [entry("a.txt", { sha512: D256 })] }), refused("C8", "INVALID_HEX", "/files/0/sha512")),
    m("c8-hex-sha256-length", base({ files: [entry("a.txt", { sha256: D512 })] }), refused("C8", "INVALID_HEX", "/files/0/sha256")),
    m("c8-code-major-order", base({ files: [entry("a.txt", { bytes: "x" }), entry("-b")] }), refused("C8", "INVALID_PATH", "/files/1/path", "LEADING_HYPHEN")),
    // C9.
    m("c9-not-sorted", base({ files: [entry("b.txt"), entry("a.txt")] }), refused("C9", "NOT_SORTED", "/files/1")),
    m("c9-not-sorted-sidecars", base({ sidecarPaths: ["z.sig", "y.sig"] }), refused("C9", "NOT_SORTED", "/sidecarPaths/1")),
    m("c9-duplicate", base({ files: [entry("a.txt"), entry("a.txt")] }), refused("C9", "DUPLICATE_PATH", "/files/1")),
    m("c9-case-fold", base({ files: [entry("A.txt"), entry("a.txt")] }), refused("C9", "CASE_FOLD_COLLISION", "/files/1")),
    m("c9-case-fold-prefix", base({ files: [entry("Docs/x"), entry("docs/y")] }), refused("C9", "CASE_FOLD_COLLISION", "/files/1")),
    m("c9-prefix-conflict", base({ files: [entry("a"), entry("a/b")] }), refused("C9", "PATH_PREFIX_CONFLICT", "/files/1")),
    m("c9-prefix-conflict-self", base({ files: [entry("a/b")], selfPath: "a" }), refused("C9", "PATH_PREFIX_CONFLICT", "/selfPath")),
    m("c9-self-conflict", base({ selfPath: "a.txt" }), refused("C9", "SELF_PATH_CONFLICT", "/selfPath")),
    m("c9-sidecar-conflict", base({ sidecarPaths: ["a.txt"] }), refused("C9", "SIDECAR_CONFLICT", "/sidecarPaths/0")),
    m("c9-sorted-before-case-fold", base({ files: [entry("b"), entry("A"), entry("a")] }), refused("C9", "NOT_SORTED", "/files/1")),
    // Precedence across classes (the first failing check).
    m("precedence-c4-over-c5", { type: "walletwall.integrity.manifest", manifestVersion: "9", zz: 1 }, refused("C4", "UNSUPPORTED_VERSION", "/manifestVersion")),
    m("precedence-c6-over-c8", base({ files: [], subject: { kind: "x", id: "y" } }), refused("C6", "FILES_EMPTY", "/files")),
    m("precedence-c7-over-c8", base({ files: [entry("-a", { extra: "1" })] }), refused("C7", "UNKNOWN_MEMBER", "/files/0")),
    m("precedence-c8-over-c9", base({ files: [entry("b.txt"), entry("a.txt", { bytes: "x" })] }), refused("C8", "INVALID_DECIMAL", "/files/1/bytes")),
  ];
}

function argumentCases(): Case[] {
  const a = (id: string, value: string, reason: string | null): Case => ({
    id, kind: "EXPECTATION_ARGUMENT", input: { hex: hex(value) },
    expected: reason === null ? { admission: "ADMITTED" } : { admission: "REFUSED", class: "E3", code: "EXPECTATION_MALFORMED", reason },
  });
  return [
    a("argument-valid", D512, null),
    a("argument-sha256-length", D256, "DIGEST_LENGTH"),
    a("argument-127", D512.slice(1), "DIGEST_LENGTH"),
    a("argument-129", `${D512}0`, "DIGEST_LENGTH"),
    a("argument-empty", "", "DIGEST_LENGTH"),
    a("argument-upper", D512.toUpperCase(), "DIGEST_CHARACTER"),
    a("argument-non-hex", `${D512.slice(0, 127)}g`, "DIGEST_CHARACTER"),
    a("argument-space", ` ${D512.slice(1)}`, "DIGEST_CHARACTER"),
  ];
}

function sumsCases(): Case[] {
  const s = (id: string, text: string | Uint8Array, argument: string, platform: "POSIX" | "WINDOWS", expected: Expected): Case => ({
    id, kind: "SUMS_FILE", input: { hex: hex(text), argument: hex(argument), platform }, expected,
  });
  const ok: Expected = { admission: "ADMITTED", digest: D512 };
  const bad = (reason: string): Expected => ({ admission: "REFUSED", class: "E3", code: "EXPECTATION_MALFORMED", reason });
  const name: Expected = { admission: "REFUSED", class: "E4", code: "EXPECTATION_NAME_MISMATCH", reason: null };
  return [
    s("sums-two-spaces", `${D512}  a.txt\n`, "a.txt", "POSIX", ok),
    s("sums-asterisk", `${D512} *a.txt\n`, "dir/a.txt", "POSIX", ok),
    s("sums-directory-prefix", `${D512}  dir/a.txt\n`, "a.txt", "POSIX", ok),
    s("sums-dot-prefix", `${D512}  ./a.txt\n`, "/abs/path/a.txt", "POSIX", ok),
    s("sums-windows-argument", `${D512}  a.txt\n`, `C:${BS}x${BS}a.txt`, "WINDOWS", ok),
    s("sums-posix-backslash-is-a-character", `${D512}  a.txt\n`, `C:${BS}x${BS}a.txt`, "POSIX", name),
    s("sums-name-mismatch", `${D512}  b.txt\n`, "a.txt", "POSIX", name),
    s("sums-bom", Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from(`${D512}  a.txt\n`)]), "a.txt", "POSIX", { admission: "REFUSED", class: "E2", code: "BOM_NOT_ALLOWED", reason: null }),
    s("sums-invalid-utf8", Uint8Array.from([...Buffer.from(`${D512}  a`), 0xc0, 0x80, 0x0a]), "a", "POSIX", { admission: "REFUSED", class: "E2", code: "INVALID_UTF8", reason: null }),
    s("sums-two-lines", `${D512}  a.txt\n${D512}  b.txt\n`, "a.txt", "POSIX", bad("LINE_COUNT")),
    s("sums-no-final-lf", `${D512}  a.txt`, "a.txt", "POSIX", bad("LINE_COUNT")),
    s("sums-crlf", `${D512}  a.txt\r\n`, "a.txt", "POSIX", bad("CARRIAGE_RETURN")),
    s("sums-escaped-name", `${BS}${D512}  a${BS}nb\n`, "a", "POSIX", bad("ESCAPED_NAME")),
    s("sums-digest-127", `${D512.slice(1)}  a.txt\n`, "a.txt", "POSIX", bad("DIGEST_LENGTH")),
    s("sums-sha256-value", `${D256}  a.txt\n`, "a.txt", "POSIX", bad("DIGEST_LENGTH")),
    s("sums-no-space", `${D512}\n`, "a.txt", "POSIX", bad("SEPARATOR")),
    s("sums-upper-digest", `${D512.toUpperCase()}  a.txt\n`, "a.txt", "POSIX", bad("DIGEST_CHARACTER")),
    s("sums-bad-separator", `${D512} -a.txt\n`, "a.txt", "POSIX", bad("SEPARATOR")),
    s("sums-name-empty", `${D512}  \n`, "a.txt", "POSIX", bad("NAME_EMPTY")),
    s("sums-name-non-ascii", `${D512}  a${String.fromCodePoint(0xe9)}\n`, "a.txt", "POSIX", bad("NAME_CHARACTER")),
    s("sums-several-defects", `${D512.slice(2)}  a.txt\r\n`, "b.txt", "POSIX", bad("CARRIAGE_RETURN")),
  ];
}

function pathRefCases(): Case[] {
  const p = (id: string, bytes: Uint8Array | string, pathRef: string): Case => ({ id, kind: "PATHREF", input: { hex: hex(bytes) }, expected: { pathRef } });
  const h = (b: Uint8Array | string): string => `~hex:${hex(b)}`;
  const deep = Array(17).fill("d").join("/");
  const long = `${"a".repeat(60)}/${"b".repeat(60)}/${"c".repeat(60)}/${"d".repeat(58)}`;
  return [
    p("pathref-relpath", "docs/a.txt", "docs/a.txt"),
    p("pathref-space", "a b.txt", h("a b.txt")),
    p("pathref-non-ascii", `caf${String.fromCodePoint(0xe9)}`, h(`caf${String.fromCodePoint(0xe9)}`)),
    p("pathref-invalid-bytes", Uint8Array.from([0x61, 0xff, 0xfe]), h(Uint8Array.from([0x61, 0xff, 0xfe]))),
    p("pathref-wtf8-high-surrogate", Uint8Array.from([0x78, 0xed, 0xa0, 0x80]), h(Uint8Array.from([0x78, 0xed, 0xa0, 0x80]))),
    p("pathref-wtf8-low-surrogate", Uint8Array.from([0x78, 0xed, 0xb0, 0x80]), h(Uint8Array.from([0x78, 0xed, 0xb0, 0x80]))),
    p("pathref-17-levels", deep, h(deep)),
    p("pathref-241-bytes", long, h(long)),
    p("pathref-reserved", "x/CON", h("x/CON")),
    p("pathref-trailing-dot", "t.", h("t.")),
    p("pathref-trailing-space", "u ", h("u ")),
    p("pathref-root", "", "~hex:"),
    p("pathref-bidi-control", `a${String.fromCodePoint(0x202e)}b`, h(`a${String.fromCodePoint(0x202e)}b`)),
  ];
}

export function allCases(): Case[] {
  return [...l0Cases(), ...jcsCases(), ...manifestCases(), ...argumentCases(), ...sumsCases(), ...pathRefCases()];
}
