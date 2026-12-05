/**
 * L0 known answers and operating-system tools (T-L0), the conformance vectors and the `vectors` command (T-VEC), and the
 * independent Python confirmer (T-PY). Published known answers (FIPS 180-2 Appendix C) and tools that share no
 * WalletWall code are the ground truth for L0; the Python confirmer, written from the specification alone, is the
 * second implementation for the static layers.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { VECTOR_FILE_SHA512 } from "../src/core/constants.ts";
import { admitManifestBytes } from "../src/core/manifest.ts";
import type { RunObject } from "../src/core/objects.ts";
import { fingerprintRun, type RunOutcome } from "../src/core/run.ts";
import { TAGS } from "../src/core/vocabulary.ts";
import { l1Digest } from "../src/node/identity.ts";
import { CHECKED_AT, CLI, PLATFORM, ROOT, VERIFIER, WINDOWS, drive, runBuild, runCli, testBuild } from "./support/harness.ts";
import { M448, M896, NIST } from "./support/vector-cases.ts";
import { buildVectorFile, VECTOR_FILE } from "./support/gen-vectors.ts";
import { validateRun } from "./support/schema.ts";
import { createOwnedRun } from "../../mcp/test/support/owned-temp.ts";

const workRun = createOwnedRun();
const work = workRun.dir;
after(() => workRun.dispose());
const file = (name: string, bytes: string | Uint8Array): string => {
  const p = join(work, name);
  writeFileSync(p, bytes);
  return p;
};
async function l0(path: string): Promise<string> {
  const { outcome } = await drive(fingerprintRun({ target: path, expectation: { source: "NONE" }, receipt: null, verifier: VERIFIER, platform: PLATFORM, checkedAt: CHECKED_AT }));
  return (outcome as Extract<RunOutcome, { kind: "RESULT" }>).result.fingerprint!.descriptor!.digest;
}

/** Digests from operating-system tools that share no WalletWall code, where present. */
function toolDigests(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  const run = (name: string, cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): void => {
    if (out[name] !== undefined) return;
    const r = spawnSync(cmd, args, { encoding: "utf8", env });
    if (r.status === 0) {
      const m = /\b([0-9a-fA-F]{128})\b/.exec(r.stdout.replace(/(?<=[0-9a-fA-F]) (?=[0-9a-fA-F])/g, ""));
      if (m) out[name] = m[1]!.toLowerCase();
    }
  };
  if (WINDOWS) {
    const ps = ["-NoProfile", "-NonInteractive", "-Command", `(Get-FileHash -Algorithm SHA512 -LiteralPath '${path}').Hash`];
    run("Get-FileHash", "pwsh", ps);
    // Windows PowerShell 5.1 cannot load its modules with the module path PowerShell 7 exports: give it its own.
    const { PSModulePath: _ignored, ...env } = process.env;
    run("Get-FileHash", "powershell", ps, env);
    run("certutil", "certutil", ["-hashfile", path, "SHA512"]);
  } else {
    run("sha512sum", "sha512sum", [path]);
    run("shasum", "shasum", ["-a", "512", path]);
    run("openssl", "openssl", ["dgst", "-sha512", path]);
  }
  return out;
}

describe("T-L0 raw file fingerprints (section 7)", () => {
  test("T-L0-01 NIST SHA-512 known answers through the streaming read path: empty, abc, the 448- and 896-bit messages, one million a", async () => {
    assert.equal(await l0(file("empty", "")), NIST.empty);
    assert.equal(await l0(file("abc", "abc")), NIST.abc);
    assert.equal(await l0(file("m448", M448)), NIST.m448);
    assert.equal(await l0(file("m896", M896)), NIST.m896);
    assert.equal(await l0(file("million", "a".repeat(1000000))), NIST.millionA);
  });
  test("T-L0-02 lengths 111, 112, 127, 128, 239 and 240 bytes (padding boundaries) equal the operating-system tools' values", async () => {
    for (const n of [111, 112, 127, 128, 239, 240]) {
      const p = file(`len${n}`, "a".repeat(n));
      const tools = toolDigests(p);
      assert.ok(Object.keys(tools).length >= 1, "at least one operating-system tool is available");
      for (const [tool, d] of Object.entries(tools)) assert.equal(await l0(p), d, `${tool} ${n}`);
    }
  });
  test("T-L0-03 a CRLF/LF pair and a BOM/no-BOM pair of otherwise equal files have different digests: no normalization", async () => {
    assert.notEqual(await l0(file("lf", "line\n")), await l0(file("crlf", "line\r\n")));
    assert.notEqual(await l0(file("nobom", "text")), await l0(file("bom", Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from("text")]))));
  });
  test("T-L0-04 sha512sum, shasum -a 512, openssl dgst -sha512 and Get-FileHash agree with the vector file's L0 values", () => {
    const vectors = (JSON.parse(readFileSync(VECTOR_FILE, "utf8")) as { vectors: { id: string; kind: string; input: { hex: string; repeat: string }; expected: { digest: string } }[] }).vectors.filter((v) => v.kind === "L0");
    let compared = 0;
    for (const v of vectors) {
      const p = file(v.id, Buffer.from(v.input.hex.repeat(Number(v.input.repeat)), "hex"));
      for (const d of Object.values(toolDigests(p))) {
        assert.equal(d, v.expected.digest, v.id);
        compared++;
      }
    }
    assert.ok(compared >= vectors.length);
  });
  test("T-L0-05 the L0 text form reproduces sha512sum output byte for byte", { skip: WINDOWS && "sha512sum is a POSIX tool" }, () => {
    const p = file("sums-name.txt", "reproduce me\n");
    const human = spawnSync(process.execPath, [CLI, "fingerprint", "sums-name.txt"], { cwd: work, encoding: "utf8" }).stdout;
    const tool = spawnSync("sha512sum", ["sums-name.txt"], { cwd: work, encoding: "utf8" }).stdout;
    const line = /^sha512sum form: (.*)$/m.exec(human)![1]!;
    assert.equal(`${line}\n`, tool);
    assert.ok(p.length > 0);
  });
});

describe("T-VEC the conformance vectors and the vectors command (section 15.3)", () => {
  test("T-VEC-00 the committed vector file is current, its SHA-512 is the pin built into the verifier, and every hand-written expectation agrees", () => {
    const { text, mismatches } = buildVectorFile();
    assert.deepEqual(mismatches, []);
    assert.equal(readFileSync(VECTOR_FILE, "utf8"), text, "regenerate with gen-vectors.ts");
    assert.equal(createHash("sha512").update(readFileSync(VECTOR_FILE)).digest("hex"), VECTOR_FILE_SHA512);
  });
  test("T-VEC-01 the vectors command on the pinned file: exit 0", () => {
    const run = runCli(["vectors", "--json"]);
    assert.equal(run.code, 0);
    const r = JSON.parse(run.stdout) as RunObject;
    validateRun(r);
    assert.equal(r.counts!.failed, "0");
    assert.equal(r.counts!.total, (JSON.parse(readFileSync(VECTOR_FILE, "utf8")) as { vectors: unknown[] }).vectors.length.toString());
  });
  test("T-VEC-02 a vector file whose SHA-512 differs from the pin: VECTOR_FILE_PIN_MISMATCH; exit 2; the file is never parsed", () => {
    const b = testBuild([], { "conformance/wwip-vectors-0.1.json": "{ this is not JSON" });
    try {
      const run = runBuild(b.cli, ["vectors", "--json"]);
      assert.equal(run.code, 2);
      const r = JSON.parse(run.stdout) as RunObject;
      assert.deepEqual(r.findings.map((x) => x.code), ["VECTOR_FILE_PIN_MISMATCH"]);
      assert.equal(r.counts, null);
    } finally {
      b.cleanup();
    }
  });
  test("T-VEC-03 a missing, an oversized, and (with a test pin) a malformed vector file: exit 66; exit 2; exit 2", () => {
    const pinned = (text: string): { file: string; from: string; to: string } => ({ file: "packages/evidence-integrity/src/core/constants.ts", from: VECTOR_FILE_SHA512, to: createHash("sha512").update(text).digest("hex") });
    const malformed = `${JSON.stringify({ type: "walletwall.integrity.conformance-vectors", vectorsVersion: "0.1", profileVersion: "0.1", vectors: [] })}\n`;
    const cases: [ReturnType<typeof testBuild>, number, string][] = [
      [testBuild([{ file: "scripts/evidence-verify.ts", from: "conformance/wwip-vectors-0.1.json", to: "conformance/absent.json" }]), 66, "INPUT_NOT_FOUND"],
      [testBuild([], { "conformance/wwip-vectors-0.1.json": " ".repeat(33554433) }), 2, "VECTOR_FILE_TOO_LARGE"],
      [testBuild([pinned(malformed)], { "conformance/wwip-vectors-0.1.json": malformed }), 2, "VECTOR_FILE_MALFORMED"],
    ];
    for (const [b, code, finding] of cases) {
      try {
        const run = runBuild(b.cli, ["vectors", "--json"]);
        assert.equal(run.code, code, run.stderr);
        assert.deepEqual((JSON.parse(run.stdout) as RunObject).findings.map((x) => x.code), [finding]);
      } finally {
        b.cleanup();
      }
    }
  });
  test("T-VEC-04 a test build with one deliberately wrong expected value: the vector is listed in failures; exit 1", () => {
    const original = readFileSync(VECTOR_FILE, "utf8");
    const wrong = original.replace(NIST.abc, `0${NIST.abc.slice(1)}`);
    assert.notEqual(wrong, original);
    const b = testBuild([{ file: "packages/evidence-integrity/src/core/constants.ts", from: VECTOR_FILE_SHA512, to: createHash("sha512").update(wrong).digest("hex") }], { "conformance/wwip-vectors-0.1.json": wrong });
    try {
      const run = runBuild(b.cli, ["vectors", "--json"]);
      assert.equal(run.code, 1);
      const r = JSON.parse(run.stdout) as RunObject;
      assert.deepEqual([r.outcome, r.failures, r.counts!.failed], ["NEGATIVE", ["l0-nist-abc"], "1"]);
    } finally {
      b.cleanup();
    }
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
const CONFIRMER = join(ROOT, "conformance", "wwip-python", "confirm.py");

describe("T-PY the independent Python confirmer (standard library only)", () => {
  const py = python();
  test("T-PY-01 the Python confirmer agrees with the reference on every vector: L0, JCS-WW, preimage identities, admission with precedence, paths, C3a, expectations and PathRef", () => {
    assert.ok(py !== null, "Python 3 is available on the CI runners");
    const r = spawnSync(py, ["-I", CONFIRMER, VECTOR_FILE], { encoding: "utf8" });
    const total = (JSON.parse(readFileSync(VECTOR_FILE, "utf8")) as { vectors: unknown[] }).vectors.length;
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`confirmer: total ${total} passed ${total} failed 0`));
  });
  test("T-PY-02 positive control: a deliberately wrong expected value makes the confirmer fail, naming that vector", () => {
    assert.ok(py !== null);
    const mutated = file("mutated-vectors.json", readFileSync(VECTOR_FILE, "utf8").replace(NIST.empty, `${NIST.empty.slice(0, 127)}0`));
    const r = spawnSync(py, ["-I", CONFIRMER, mutated], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /FAIL l0-nist-empty:/);
    assert.match(r.stdout, /failed 1\b/);
  });
  test("T-ADM-01 a minimal manifest is admitted; its identity equals the vector expectation the Python confirmer checks", () => {
    const vectors = (JSON.parse(readFileSync(VECTOR_FILE, "utf8")) as { vectors: { id: string; input: { hex: string }; expected: { identity: string } }[] }).vectors;
    const minimal = vectors.find((v) => v.id === "manifest-minimal")!;
    const a = admitManifestBytes(Buffer.from(minimal.input.hex, "hex"));
    assert.ok(a.ok);
    assert.equal(l1Digest(TAGS.manifest, a.manifest.value).digest, minimal.expected.identity);
  });
});

