import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { canonicalize } from "../../src/canonical.ts";
import { domainSeparatedBytes } from "../../src/preimage.ts";
import { attestationPreimage, domainSeparatedPreimage, type AttestationStatement } from "../../src/wallprint/attestation.ts";
import { checkpointPreimage, type CheckpointStatement } from "../../src/wallprint/checkpoint.ts";
import { ROOT } from "../support/harness.ts";

/**
 * The domain-separated byte construction lives in a leaf module with no imports (src/preimage.ts); WallPrint's
 * `domainSeparatedPreimage` is the compatibility wrapper over it. These tests pin that the leaf imports nothing, that the
 * shipped server does not acquire it, and that the wrapper's bytes, errors and order of effects are the ones it had before
 * the construction moved: the golden values below were recorded from that implementation (main at 4e388a37).
 */

const read = (p: string): string => readFileSync(`${ROOT}${p}`, "utf8").replace(/\r\n/g, "\n");
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
/** The wrapper as a caller outside the type contract sees it (plain JavaScript, or TypeScript through `any`). */
const loose = domainSeparatedPreimage as (tag?: unknown, value?: unknown) => Uint8Array;
const WWEP_REFUSAL = { name: "WwError", code: "CANONICALIZATION_FAILED", message: "Value cannot be canonicalized under RFC 8785 / I-JSON rules." };
const nested = (depth: number): unknown => {
  let value: unknown = "d";
  for (let i = 0; i < depth; i++) value = [value];
  return value;
};
const fresh = (bytes: Uint8Array): void => {
  assert.equal(bytes.constructor, Uint8Array);
  assert.equal(bytes.byteOffset, 0);
  assert.equal(bytes.buffer.byteLength, bytes.length, "the array owns its whole buffer");
};

describe("the leaf module: no imports, bytes only", () => {
  test("src/preimage.ts imports nothing, names no algorithm and exports the one function", async () => {
    const code = read("packages/mcp/src/preimage.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\bimport\b|\brequire\s*\(|\bfrom\s*["']/, "no static, dynamic or CommonJS import");
    assert.doesNotMatch(code, /crypto|createHash|subtle|digest|\bsha\d|ed25519|\bsign|\bverify|canonicalize|JSON\./i, "it builds bytes; it does not canonicalize, hash, sign or verify");
    assert.deepEqual(Object.keys(await import("../../src/preimage.ts")), ["domainSeparatedBytes"]);
  });

  test("it builds exactly UTF-8(tag) || 0x00 || UTF-8(canonicalText), in a fresh array every call", () => {
    const pairs: [string, string][] = [["", ""], ["t", "{}"], ["walletwall.example/0.1/purpose", '{"a":"1"}'], ["\u00E9\u{1F600}", '{"k":"\u00FC"}']];
    for (const [tag, text] of pairs) {
      const bytes = domainSeparatedBytes(tag, text);
      assert.deepEqual(bytes, Uint8Array.from([...utf8(tag), 0, ...utf8(text)]), JSON.stringify([tag, text]));
      fresh(bytes);
    }
    const a = domainSeparatedBytes("t", "{}");
    const b = domainSeparatedBytes("t", "{}");
    assert.notEqual(a.buffer, b.buffer, "no buffer is shared between calls");
  });

  test("it checks nothing: an embedded 0x00 and lone surrogates pass through exactly as the encoder writes them", () => {
    assert.equal(hex(domainSeparatedBytes("", "")), "00");
    assert.equal(hex(domainSeparatedBytes("a\u0000b", "x")), "6100620078");
    assert.equal(hex(domainSeparatedBytes("\uD800", "\uDFFF")), "efbfbd00efbfbd");
  });
});

describe("the shipped server does not acquire the helper", () => {
  test("the bundle carries no preimage module and no domainSeparatedBytes (control: it does carry the canonicalizer)", () => {
    const bundle = read("plugin/server/walletwall-mcp.mjs");
    assert.ok(bundle.includes("// packages/mcp/src/canonical.ts"), "control: esbuild module markers are present, so their absence below means something");
    assert.equal(bundle.includes("packages/mcp/src/preimage.ts"), false);
    assert.equal(bundle.includes("domainSeparatedBytes"), false);
  });
});

describe("the wrapper is the function it was before the extraction", () => {
  test("same name and arity, and it is the helper over the engine's RFC 8785 text", () => {
    assert.equal(domainSeparatedPreimage.name, "domainSeparatedPreimage");
    assert.equal(domainSeparatedPreimage.length, 2);
    const values: [string, unknown][] = [["", {}], ["t", "x"], ["walletwall.example/0.1/purpose", { b: [true, null], a: "1" }]];
    for (const [tag, value] of values) {
      const bytes = domainSeparatedPreimage(tag, value);
      assert.deepEqual(bytes, domainSeparatedBytes(tag, canonicalize(value)));
      fresh(bytes);
    }
  });

  test("UTF-8, empty, embedded-NUL and Unicode cases give the recorded bytes", () => {
    const golden: [string, unknown, string][] = [
      ["", {}, "007b7d"],
      ["", "", "002222"],
      ["walletwall.example/0.1/purpose", { a: "1", b: ["x", true, null] }, "77616c6c657477616c6c2e6578616d706c652f302e312f707572706f7365007b2261223a2231222c2262223a5b2278222c747275652c6e756c6c5d7d"],
      ["a\u0000b", "x", "61006200227822"],
      ["t", "x\u0000y", "740022785c75303030307922"],
      ["\u00E9\u{1F600}", { k: "\u00FC\u{1F600}" }, "c3a9f09f9880007b226b223a22c3bcf09f9880227d"],
      ["\uD800", {}, "efbfbd007b7d"],
      ["t", { "\uFFFF": "1", "\u{1F600}": "2", z: "3", "\u00E9": "4" }, "74007b227a223a2233222c22c3a9223a2234222c22f09f9880223a2232222c22efbfbf223a2231227d"],
      ["t", "\u2028\u2029\u0007\t\n", "740022e280a8e280a95c75303030375c745c6e22"],
    ];
    for (const [tag, value, expected] of golden) assert.equal(hex(domainSeparatedPreimage(tag, value)), expected, JSON.stringify([tag, value]));
  });

  test("long and deeply nested values give the recorded bytes", () => {
    assert.equal(hex(domainSeparatedPreimage("t", nested(40))), `7400${"5b".repeat(40)}226422${"5d".repeat(40)}`);
    assert.equal(hex(domainSeparatedPreimage("t", "a".repeat(100000))), `740022${"61".repeat(100000)}22`);
  });

  test("a tag outside the type contract is turned into text exactly as TextEncoder turns it (a missing tag is empty)", () => {
    const golden: [unknown, string][] = [
      [undefined, "007b7d"],
      [null, "6e756c6c007b7d"],
      [5, "35007b7d"],
      [10n, "3130007b7d"],
      [{ toString: () => "obj" }, "6f626a007b7d"],
    ];
    for (const [tag, expected] of golden) assert.equal(hex(loose(tag, {})), expected, String(typeof tag));
  });

  test("a value the engine cannot canonicalize fails with the engine's own refusal, unchanged", () => {
    for (const value of [1, "\uD800", new Date(0), nested(65), { a: undefined }]) assert.throws(() => domainSeparatedPreimage("t", value), WWEP_REFUSAL);
    assert.throws(() => loose(), WWEP_REFUSAL, "no arguments: the missing value is refused, the missing tag is not");
  });

  test("the tag becomes text before the value is read: a bad tag fails first, whatever the value", () => {
    for (const value of [{}, 1]) {
      assert.throws(() => loose(Symbol("s"), value), (e: unknown) => e instanceof TypeError);
      const refusal = new Error("tag conversion refused");
      const throwing = { toString: (): string => { throw refusal; } };
      assert.throws(() => loose(throwing, value), (e: unknown) => e === refusal);
    }
    for (const [valid, outcome] of [[true, "74007b2261223a2231227d"], [false, "refused"]] as const) {
      const log: string[] = [];
      const tag = { toString: (): string => { log.push("tag"); return "t"; } };
      const value = { get a(): unknown { log.push("value"); return valid ? "1" : 1; } };
      if (valid) assert.equal(hex(loose(tag, value)), outcome);
      else assert.throws(() => loose(tag, value), WWEP_REFUSAL);
      assert.deepEqual(log, ["tag", "value"]);
    }
  });
});

describe("every committed signed preimage is rebuilt byte for byte", () => {
  interface Vector {
    signedBytes?: { domainTag: string; preimage: string };
    envelope?: { statement?: AttestationStatement };
    checkpoint?: { statement?: CheckpointStatement };
  }
  const files: [string, number, (v: Vector) => Uint8Array | null][] = [
    ["wallprint-attestation-vectors-0.1.json", 35, (v) => (v.envelope?.statement === undefined ? null : attestationPreimage(v.envelope.statement))],
    ["wallprint-checkpoint-vectors-0.1.json", 44, (v) => (v.checkpoint?.statement === undefined ? null : checkpointPreimage(v.checkpoint.statement))],
    ["wallprint-governance-ceremony-vectors-0.1.json", 3, () => null],
  ];
  for (const [file, minimum, caller] of files) {
    test(`${file}: the helper, the wrapper and the real caller all give the committed bytes`, () => {
      const vectors = (JSON.parse(read(`packages/mcp/test/wallprint/fixtures/${file}`)) as { vectors: Vector[] }).vectors.filter((v) => v.signedBytes !== undefined);
      assert.ok(vectors.length >= minimum, `${vectors.length} vectors with signed bytes`);
      for (const v of vectors) {
        const { domainTag, preimage } = v.signedBytes!;
        const committed = utf8(preimage);
        const boundary = preimage.indexOf("\u0000");
        const canonicalText = preimage.slice(boundary + 1);
        assert.equal(preimage.slice(0, boundary), domainTag);
        assert.deepEqual(domainSeparatedBytes(domainTag, canonicalText), committed);
        assert.deepEqual(domainSeparatedPreimage(domainTag, JSON.parse(canonicalText)), committed);
        const viaCaller = caller(v);
        if (viaCaller !== null) assert.deepEqual(viaCaller, committed);
      }
    });
  }
});
