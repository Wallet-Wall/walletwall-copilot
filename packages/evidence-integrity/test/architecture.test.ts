/**
 * Layering and dependency rules of the reference implementation (Appendix A, DL-1 to DL-10; T-DEP) and the absence of
 * network code (I-7; T-NET). Each rule is checked by a function that is also run on planted violations (positive
 * controls), so a checker that finds nothing cannot pass quietly.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createOwnedRun } from "../../mcp/test/support/owned-temp.ts";
import { CLI, ROOT, manifestValue, sha512, writeManifest } from "./support/harness.ts";

const rel = (p: string): string => relative(ROOT, p).replaceAll("\\", "/");
const read = (r: string): string => readFileSync(join(ROOT, r), "utf8");
const listTs = (dir: string): string[] => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".ts")).map((f) => `${dir}/${f}`);

const CORE = listTs("packages/evidence-integrity/src/core");
const L3 = "packages/evidence-integrity/src/node/identity.ts";
const L4 = "packages/evidence-integrity/src/node/fs-adapter.ts";
const L5 = "scripts/evidence-verify.ts";
const STRICT = "packages/mcp/src/wallprint/strict-json.ts";

/** Comments and string literals removed, so a scan sees code only. */
export function codeOnly(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
    .replace(/`(?:\\[\s\S]|[^`\\])*`/g, "``")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''");
}

export interface Import {
  readonly spec: string;
  readonly names: readonly string[] | "*" | "SIDE_EFFECT";
}

export function importsOf(src: string): Import[] {
  const out: Import[] = [];
  for (const m of src.matchAll(/^\s*(?:import|export)\s+(?:type\s+)?([\s\S]*?)\s+from\s+"([^"]+)";/gm)) {
    const clause = m[1]!;
    const braces = /\{([\s\S]*)\}/.exec(clause);
    const names = clause.includes("*") ? "*" : braces ? braces[1]!.split(",").map((s) => s.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]!).filter(Boolean) : [clause.trim()];
    out.push({ spec: m[2]!, names });
  }
  for (const m of src.matchAll(/^\s*import\s+"([^"]+)";/gm)) out.push({ spec: m[1]!, names: "SIDE_EFFECT" });
  return out;
}

const resolveRel = (from: string, spec: string): string => rel(resolve(join(ROOT, dirname(from)), spec));

/** The static closure of a file: every relative file reached, and every bare specifier seen. */
export function closure(start: readonly string[], text: (r: string) => string = read): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const todo = [...start];
  while (todo.length > 0) {
    const f = todo.pop()!;
    if (files.has(f)) continue;
    files.add(f);
    for (const i of importsOf(text(f))) {
      if (i.spec.startsWith(".")) todo.push(resolveRel(f, i.spec));
      else bare.add(i.spec);
    }
  }
  return { files, bare };
}

interface Rule {
  readonly files: readonly string[];
  readonly allowedFiles: (f: string) => boolean;
  readonly allowedBare: Readonly<Record<string, readonly string[] | "ANY">>;
}
const isCore = (f: string): boolean => f.startsWith("packages/evidence-integrity/src/core/");
const RULES: Readonly<Record<string, Rule>> = {
  L2: { files: CORE, allowedFiles: (f) => isCore(f) || f === STRICT, allowedBare: {} },
  L3: { files: [L3], allowedFiles: (f) => isCore(f) || [STRICT, "packages/mcp/src/canonical.ts", "packages/mcp/src/preimage.ts"].includes(f), allowedBare: { "node:crypto": ["createHash"] } },
  L4: { files: [L4], allowedFiles: (f) => isCore(f) || f === STRICT, allowedBare: { "node:fs": "ANY", "node:path": "ANY", "node:crypto": ["createHash"] } },
  L5: { files: [L5], allowedFiles: (f) => isCore(f) || [STRICT, L3, L4, "packages/mcp/src/canonical.ts", "packages/mcp/src/preimage.ts", "packages/mcp/src/errors.ts"].includes(f), allowedBare: {} },
};

/** DL-1: every direct import of the layer's files, and its relative closure, stays inside the allow-list. */
export function layerViolations(name: keyof typeof RULES, text: (r: string) => string = read): string[] {
  const rule = RULES[name]!;
  const v: string[] = [];
  for (const f of rule.files) {
    for (const i of importsOf(text(f))) {
      if (i.spec.startsWith(".")) {
        const target = resolveRel(f, i.spec);
        if (!rule.allowedFiles(target)) v.push(`${f} imports ${target}`);
        if (name === "L5" && target === L4 && (i.names === "*" || i.names === "SIDE_EFFECT" || i.names.some((n) => n !== "createProductionAdapter"))) v.push(`${f} imports more than createProductionAdapter from L4`);
      } else {
        const allowed = rule.allowedBare[i.spec];
        if (allowed === undefined) v.push(`${f} imports ${i.spec}`);
        else if (allowed !== "ANY" && (i.names === "*" || i.names === "SIDE_EFFECT" || i.names.some((n) => !allowed.includes(n)))) v.push(`${f} imports more than ${allowed.join(",")} from ${i.spec}`);
      }
    }
    const code = codeOnly(text(f));
    if (/\bimport\s*\(/.test(code) || /\brequire\s*\(/.test(code)) v.push(`${f} uses a dynamic import or require`);
  }
  return v;
}

const FORBIDDEN_GLOBALS = ["process", "Buffer", "fetch", "XMLHttpRequest", "WebSocket", "setTimeout", "setInterval", "queueMicrotask", "Date", "crypto", "performance", "require", "globalThis", "eval"];
/** DL-2: no global with input, output, time or randomness in the pure core. */
export function globalViolations(text: (r: string) => string = read): string[] {
  const v: string[] = [];
  for (const f of CORE) {
    const code = codeOnly(text(f));
    for (const g of FORBIDDEN_GLOBALS) if (new RegExp(`(?<![.\\w$])${g}(?![\\w$])`).test(code)) v.push(`${f} uses ${g}`);
    if (/\bMath\s*\.\s*random\b/.test(code)) v.push(`${f} uses Math.random`);
  }
  return v;
}

const NETWORK = /^(?:node:)?(?:net|http|https|http2|tls|dns|dns\/promises|dgram|undici)$/;
export function networkViolations(text: (r: string) => string = read): string[] {
  const v: string[] = [];
  for (const f of [...CORE, L3, L4, L5]) {
    for (const i of importsOf(text(f))) if (NETWORK.test(i.spec)) v.push(`${f} imports ${i.spec}`);
    if (/(?<![.\w$])(?:fetch|WebSocket|XMLHttpRequest|EventSource)(?![\w$])/.test(codeOnly(text(f)))) v.push(`${f} uses a network global`);
  }
  return v;
}

const planted = (file: string, extra: string): ((r: string) => string) => (r) => (r === file ? `${extra}\n${read(r)}` : read(r));

/**
 * RE-4: nothing from L2 to L5 deletes, renames or links a file, or writes, truncates or changes one by path. The only
 * path-taking receipt operation is the exclusive creation; every later one takes the descriptor it returned.
 */
const PATH_MUTATIONS = /\b(?:fs|fsp|promises)\.(?:unlink|unlinkSync|rm|rmSync|rmdir|rmdirSync|rename|renameSync|link|linkSync|symlink|symlinkSync|truncate|truncateSync|writeFile|writeFileSync|appendFile|appendFileSync|copyFile|copyFileSync|cp|cpSync|chmod|chmodSync|chown|chownSync|utimes|utimesSync|mkdir|mkdirSync|mkdtemp|mkdtempSync)\s*\(/;
const NAMED_MUTATION_IMPORT = /\bimport\s*\{[^}]*\b(?:unlink|rm|rmdir|rename|link|symlink|truncate|writeFile|appendFile|copyFile|cp|chmod|chown|utimes|mkdir|mkdtemp)(?:Sync)?\b[^}]*\}\s*from\s*["'](?:node:)?fs(?:\/promises)?["']/;
export function pathMutationViolations(text: (r: string) => string = read): string[] {
  return [...CORE, L3, L4, L5].filter((f) => PATH_MUTATIONS.test(codeOnly(text(f))) || NAMED_MUTATION_IMPORT.test(text(f)));
}

describe("T-DEP layering and dependencies (DL-1 to DL-10)", () => {
  test("T-DEP-01 the static closure of each layer equals its allow-list", () => {
    for (const name of ["L2", "L3", "L4", "L5"] as const) assert.deepEqual(layerViolations(name), [], name);
    assert.deepEqual([...closure(CORE).bare].sort(), []);
    assert.deepEqual([...closure([L3]).bare].sort(), ["node:crypto"]);
    assert.deepEqual([...closure([L4]).bare].sort(), ["node:crypto", "node:fs", "node:path"]);
    assert.deepEqual([...closure([L5]).bare].sort(), ["node:crypto", "node:fs", "node:path"]);
  });
  test("T-DEP-02 positive control: a planted forbidden import in L2 and in L4 makes the check fail", () => {
    assert.ok(layerViolations("L2", planted(CORE[0]!, 'import { readFileSync } from "node:fs";')).length > 0);
    assert.ok(layerViolations("L4", planted(L4, 'import { connect } from "node:net";')).length > 0);
    assert.ok(layerViolations("L5", planted(L5, 'import { createAdapterForTests } from "../packages/evidence-integrity/src/node/fs-adapter.ts";')).length > 0);
    assert.ok(layerViolations("L3", planted(L3, 'import { randomBytes } from "node:crypto";')).length > 0);
    assert.ok(layerViolations("L2", planted(CORE[0]!, 'const m = await import("node:fs");')).length > 0);
  });
  test("T-DEP-03 positive control: a planted forbidden global in L2 makes the check fail; the real core has none", () => {
    assert.deepEqual(globalViolations(), []);
    for (const g of ["setTimeout(() => 0, 1);", "const t = Date.now();", "const r = Math.random();", "process.exit(1);", "const b = Buffer.alloc(1);"]) {
      assert.ok(globalViolations(planted(CORE[1]!, g)).length > 0, g);
    }
  });
  test("T-DEP-04 the import graph has no cycle across layers, and nothing under packages/mcp or plugin imports evidence-integrity", () => {
    for (const f of [...CORE, L3, L4]) {
      const reach = closure(importsOf(read(f)).filter((i) => i.spec.startsWith(".")).map((i) => resolveRel(f, i.spec)));
      if (!isCore(f)) assert.ok(!reach.files.has(f), `${f} reaches itself`);
    }
    assert.ok(!closure([L3]).files.has(L4) && !closure([L4]).files.has(L3), "L3 and L4 never import each other");
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const e of readdirSync(join(ROOT, dir))) {
        const p = `${dir}/${e}`;
        if (statSync(join(ROOT, p)).isDirectory()) walk(p, out);
        else if (/\.(?:ts|mjs|js|json)$/.test(e)) out.push(p);
      }
      return out;
    };
    for (const f of [...walk("packages/mcp/src"), ...walk("plugin")]) assert.ok(!read(f).includes("evidence-integrity"), f);
  });
  test("T-DEP-05 no package entry point exports the adapter; the command line exports nothing and takes no adapter", () => {
    assert.throws(() => statSync(join(ROOT, "packages/evidence-integrity/package.json")), "no package entry point");
    assert.ok(!/\bexport\b/.test(codeOnly(read(L5))), "the command line exports nothing");
    const fromL4 = importsOf(read(L5)).filter((i) => i.spec.endsWith("fs-adapter.ts"));
    assert.deepEqual(fromL4.map((i) => i.names), [["createProductionAdapter"]]);
    assert.ok(!/\bcreateAdapterForTests\b/.test(read(L5)));
  });
  test("T-DEP-06 evidence-integrity has no canonicalizer and no preimage construction of its own; it imports the shared ones", () => {
    for (const f of [...CORE, L3, L4, L5]) {
      const code = codeOnly(read(f));
      assert.ok(!/JSON\.stringify/.test(code), `${f} serializes JSON itself`);
      assert.ok(!/\.sort\(\)[\s\S]{0,200}JSON|0x00\s*\]/.test(code), `${f} builds a preimage`);
    }
    const names = importsOf(read(L3)).flatMap((i) => (Array.isArray(i.names) ? i.names : []));
    assert.ok(names.includes("canonicalize") && names.includes("domainSeparatedBytes"));
  });
  test("T-DEP-07 the closures of main.ts and server.ts reach no evidence-integrity module (the shipped bundle is unaffected)", () => {
    for (const entry of ["packages/mcp/src/main.ts", "packages/mcp/src/server.ts"]) {
      assert.ok(![...closure([entry]).files].some((f) => f.includes("evidence-integrity")), entry);
    }
  });
  test("T-DEP-08 the shared primitives are byte-identical to their reviewed versions; WWIP adds no dependency (built-ins only)", () => {
    const pins: Record<string, string> = {
      "packages/mcp/src/preimage.ts": "56dcfd49915f8e47dff5cc8ff340a951028a3e041262407e6b317bd66eae309de1bb465d4d7b177f9a79ed020994573c834efb7304279ffa4da0fa23250b072d",
      "packages/mcp/src/canonical.ts": "937c72529f95514e4c2f2e587301612885a5771869e6482323e66ffce01584ae85460884314c663e7d75d6756743614dc7d7cb8057af5d73794ea24e5de04284",
      "packages/mcp/src/errors.ts": "98fe81da53f7764a67744a4faba0035a58c8ffb05d1c99bba45ba114d9dbdb406f8d58b927a0c1f696dceea8bb9343e4fd90c40c22c67746bda8c3c336df2079",
      "packages/mcp/src/wallprint/strict-json.ts": "7b5fc90b3b969da2b88f9db17a790238ce3bde3978a83e4dc6d7a9644158d2da7bb631d5b4befddaaff5bb80f9f0e49d2f4ad0269561206cc269d9db0b145514",
    };
    for (const [f, digest] of Object.entries(pins)) {
      assert.equal(createHash("sha512").update(readFileSync(join(ROOT, f))).digest("hex"), digest, `${f} changed: a shared primitive needs its own review; re-run the WWIP vectors and update this pin consciously`);
    }
    const bare = new Set([...closure([...CORE, L3, L4, L5]).bare]);
    for (const b of bare) assert.ok(b.startsWith("node:"), `${b} is not a built-in`);
    const py = read("conformance/wwip-python/confirm.py");
    const modules = [...py.matchAll(/^\s*(?:import|from)\s+([A-Za-z_][\w.]*)/gm)].map((m) => m[1]!.split(".")[0]!);
    for (const m of modules) assert.ok(["hashlib", "json", "os", "re", "sys", "__future__"].includes(m), `confirmer imports ${m}`);
  });
  test("T-DEP-09 RE-4: nothing in L2 to L5 deletes, renames, links, or writes or truncates a file by path; the exclusive creation is the only path-taking receipt operation; positive controls", () => {
    assert.deepEqual(pathMutationViolations(), []);
    const l4 = read(L4);
    assert.equal((codeOnly(l4).match(/\bfs\.openSync\s*\(/g) ?? []).length, 1, "one path-taking receipt operation");
    assert.match(l4, /fs\.openSync\(asPath\(p\), CREATE_FLAGS, 0o600\)/);
    assert.match(l4, /fs\.ftruncateSync\(fd, 0\)/);
    for (const plant of ["void fsp.unlink(x);", "fs.renameSync(a, b);", "fs.truncateSync(p, 0);", "void fs.promises.rename(a, b);", 'import { unlinkSync } from "node:fs";']) {
      assert.ok(pathMutationViolations(planted(L4, plant)).includes(L4), plant);
    }
    assert.ok(pathMutationViolations(planted(L5, "fs.writeFileSync(p, x);")).includes(L5));
  });
});

describe("T-NET no network (I-7)", () => {
  test("T-NET-01 static scan of L2 to L5: no net, http, https, tls, dns, undici, fetch or WebSocket; positive control", () => {
    assert.deepEqual(networkViolations(), []);
    assert.ok(networkViolations(planted(L4, 'import { request } from "node:https";')).length > 0);
    assert.ok(networkViolations(planted(CORE[2]!, "void fetch;")).length > 0);
  });
  test("T-NET-02 the command line under the repository's runtime network guard: nothing blocked", () => {
    const tempRun = createOwnedRun();
    const dir = tempRun.mkdir("scope");
    try {
      writeFileSync(join(dir, "a.txt"), "a");
      const manifest = writeManifest(join(dir, "m.json"), manifestValue([{ path: "a.txt", content: "a" }], { selfPath: "m.json" }));
      const guard = pathToFileURL(join(ROOT, "packages/mcp/test/support/guard.ts")).href;
      for (const args of [["check", "--manifest", manifest, "--root", dir, "--json"], ["fingerprint", join(dir, "a.txt"), "--expect-sha512", sha512("a")], ["vectors"]]) {
        const r = spawnSync(process.execPath, ["--import", guard, CLI, ...args], { encoding: "utf8" });
        const m = /WW_GUARD_REPORT (\{.*\})/.exec(r.stderr);
        assert.ok(m, `guard report missing: ${r.stderr}`);
        const report = JSON.parse(m[1]!) as Record<string, string[]>;
        assert.deepEqual([report["network"], report["dns"], report["spawn"], report["fsWrite"]], [[], [], [], []], args[0]);
        assert.equal(r.status, 0, r.stdout + r.stderr);
      }
    } finally {
      tempRun.dispose();
    }
  });
});
