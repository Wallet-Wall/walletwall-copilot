import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { after, before, describe, test } from "node:test";
import { INTEGRITY_POLICY, SHA256_HEX, SHA512_HEX, recordedDigest } from "../../../../scripts/integrity-policy.ts";
import { ROOT } from "../support/harness.ts";
import { createOwnedRun } from "../support/owned-temp.ts";

const read = (path: string): string => readFileSync(`${ROOT}${path}`, "utf8").replace(/\r\n/g, "\n");
const flatten = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value as Record<string, unknown>).flatMap(flatten);
};
const walk = (dir: string, root: string = ROOT): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  if (entry.name === "node_modules" || entry.name === ".git") return [];
  return entry.isDirectory() ? walk(path, root) : [relative(root, path).replaceAll("\\", "/")];
});

// Local build outputs that `npm run build:claude-directory` and `npm run build:wallprint-public` write into the
// Git-ignored dist/ folder. They are not repository files. A file beneath one of them is skipped only while Git neither
// tracks it nor would stage it (untracked and ignored); every other file, tracked or not, is scanned.
const DISPOSABLE_BUILD_OUTPUTS = Object.freeze(["dist/claude-directory/", "dist/wallprint-public/"]);
const SHA256_COMPUTATION = /(?:createHash|digest)\(["']sha256["']|sha256Hex\(/;

/** Untracked files that Git ignores beneath the declared build outputs of the checkout at `root`. */
const disposableBuildOutput = (root: string, env: NodeJS.ProcessEnv): ReadonlySet<string> =>
  new Set(
    execFileSync("git", ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ...DISPOSABLE_BUILD_OUTPUTS], { cwd: root, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      .split("\0")
      .filter(Boolean),
  );

/** The files of the checkout at `root` that compute SHA-256. The generated plugin bundle has its own test below. */
const sha256ComputationSites = (root: string, env: NodeJS.ProcessEnv = process.env): string[] => {
  const disposable = disposableBuildOutput(root, env);
  return walk(root.replace(/[\\/]$/, ""), root)
    .filter((path) => /\.(?:ts|mjs)$/.test(path))
    .filter((path) => path !== "plugin/server/walletwall-mcp.mjs")
    .filter((path) => !disposable.has(path))
    .filter((path) => SHA256_COMPUTATION.test(readFileSync(join(root, path), "utf8")))
    .sort();
};

/** Every SHA-256 record beneath security/ in the checkout at `root`, whether Git tracks it or not. */
const sha256Records = (root: string): string[] => walk(join(root, "security"), root).filter((path) => path.endsWith(".sha256")).sort();

// Independent guardrail: changing the declarative policy alone must never self-authorize a new SHA-256 exception.
const EXPECTED_SHA256_EXCEPTION_PATHS = Object.freeze([
  "canvas/brand/brand-sources.json",
  "docs/RELEASE_V0.3.0.md",
  "docs/discovery/agent-finder-icon-declaration.draft.json",
  "packages/mcp/src/canonical.ts",
  "packages/mcp/src/resources.ts",
  "packages/mcp/test/repo/discovery-readiness.test.ts",
  "packages/mcp/test/repo/mcpb.test.ts",
  "packages/mcp/test/repo/public-release.test.ts",
  "packages/mcp/test/sandbox/canonical.test.ts",
  "packages/mcp/test/support/harness.ts",
  "packages/wallprint-web/lib/digest.ts",
  "packages/wallprint-web/lib/artifact.ts",
  "packages/wallprint-web/lib/ledger.ts",
  "packages/wallprint-web/test/canonical-form.test.ts",
  "security/history/v0.3.0/plugin-artifact.sha256",
  "security/mcpb.sha256",
] as const);

const ALLOWED_SHA256_COMPUTATION_FILES = new Set([
  "scripts/pack-mcpb.ts",
  "packages/mcp/src/canonical.ts",
  "packages/mcp/src/resources.ts",
  "packages/mcp/test/repo/discovery-readiness.test.ts",
  "packages/mcp/test/repo/mcpb.test.ts",
  "packages/mcp/test/repo/public-release.test.ts",
  "packages/mcp/test/sandbox/canonical.test.ts",
  "packages/mcp/test/support/harness.ts",
  // The public WallPrint resolver computes the protocol digest (SHA-256 over RFC 8785 bytes) through Web Crypto for the
  // record and for each lifecycle event of its standing's ledger, and its
  // canonical-form parity test pins it against the engine.
  "packages/wallprint-web/lib/digest.ts",
  "packages/wallprint-web/lib/artifact.ts",
  "packages/wallprint-web/lib/ledger.ts",
  "packages/wallprint-web/test/canonical-form.test.ts",
  // WWIP 0.1 (experimental, pre-release, unaudited): the offline verifier checks a manifest entry's optional SHA-256
  // compatibility value in the same read as its SHA-512 (spec/INTEGRITY_PROFILE.md A-4, S7, S9b). SHA-256 never
  // substitutes for SHA-512 (I-3) and is never a WWIP identity; the WWIP suites use recorded known answers instead.
  "packages/evidence-integrity/src/node/fs-adapter.ts",
]);

const CURRENT_INTEGRITY_CONSUMERS = Object.freeze([
  "scripts/build-bundle.ts",
  "scripts/gen-manifest.ts",
  "scripts/gen-plugin-manifest.ts",
  "scripts/gen-canvas-brand.ts",
  "scripts/pack-plugin.ts",
  "packages/mcp/test/support/plugin-validator.ts",
]);

describe("integrity policy: algorithm means purpose, not whichever helper a file chose", () => {
  test("security/integrity-policy.json is the single policy record; TypeScript is only its fail-closed loader", () => {
    const loader = read("scripts/integrity-policy.ts");
    assert.match(loader, /security\/integrity-policy\.json/);
    assert.doesNotMatch(loader, /security\/(?:bundle|tool-manifest|plugin-manifest|plugin-artifact|mcpb)\.sha(?:256|512)/, "loader must not duplicate record paths");
    assert.equal(INTEGRITY_POLICY.policyVersion, "1");
    assert.equal(INTEGRITY_POLICY.currentAlgorithm, "sha512");
  });

  test("every WalletWall-current integrity record is policy-owned SHA-512", () => {
    const current = Object.values(INTEGRITY_POLICY.current);
    assert.equal(new Set(current).size, current.length, "current integrity paths are unique");
    for (const path of current) {
      assert.match(path, /^security\/.+\.sha512$/);
      assert.ok(existsSync(`${ROOT}${path}`), path);
      assert.match(recordedDigest(read(path)), SHA512_HEX, path);
    }
  });

  test("the policy cannot self-authorize a new SHA-256 exception", () => {
    const declared = flatten(INTEGRITY_POLICY.sha256Exceptions).sort();
    assert.deepEqual(declared, [...EXPECTED_SHA256_EXCEPTION_PATHS].sort());
    assert.equal(new Set(declared).size, declared.length, "an exception path has exactly one declared purpose");
    for (const path of declared) assert.ok(existsSync(`${ROOT}${path}`), `declared exception exists: ${path}`);
  });

  test("recursive security SHA-256 records are an exact closed set", () => {
    const actual = sha256Records(ROOT);
    const allowed = ["security/history/v0.3.0/plugin-artifact.sha256", "security/mcpb.sha256"].sort();
    assert.deepEqual(actual, allowed);
    assert.match(recordedDigest(read("security/mcpb.sha256")), SHA256_HEX);
    const historical = read("security/history/v0.3.0/plugin-artifact.sha256");
    assert.match(recordedDigest(historical), SHA256_HEX);
    assert.match(historical, /historical v0\.3\.0 release checksum/i);
  });

  test("SHA-256 computation exists only at classified source or regression sites", () => {
    assert.deepEqual(sha256ComputationSites(ROOT), [...ALLOWED_SHA256_COMPUTATION_FILES].sort());
  });

  test("generated bundle is not an independent SHA-256 authority", () => {
    const bundle = read("plugin/server/walletwall-mcp.mjs");
    assert.match(bundle, /sha256/, "WWEP SHA-256 implementation is expected to be present in generated runtime bytes");
    assert.match(read("scripts/build-bundle.ts"), /INTEGRITY_POLICY/, "bundle integrity is governed separately by current release policy");
  });

  test("current-integrity generators and validators consume central policy", () => {
    for (const path of CURRENT_INTEGRITY_CONSUMERS) {
      const text = read(path);
      assert.match(text, /INTEGRITY_POLICY/, `${path} must consume the central policy`);
      assert.doesNotMatch(text, /createHash\(["']sha256["']\)/, `${path} must not independently choose SHA-256 for current integrity`);
    }
    const mcpb = read("scripts/pack-mcpb.ts");
    assert.match(mcpb, /INTEGRITY_POLICY\.sha256Exceptions\.compatibility\.mcpRegistryArtifact/, "MCPB SHA-256 must be explicitly routed through the Registry-compatibility exception");
    assert.match(mcpb, /digest\("sha256", zip\)/, "MCPB must compute the Registry-required SHA-256 over the same ZIP bytes as current integrity");
    assert.doesNotMatch(read("scripts/pack-plugin.ts"), /security\/plugin-artifact\.sha(?:256|512)/, "plugin packer must not own a digest filename");
    assert.doesNotMatch(mcpb, /const SHA(?:256|512)_FILE = "security\//, "MCPB packer must not own digest filenames");
    assert.doesNotMatch(read("packages/mcp/test/support/plugin-validator.ts"), /"security",\s*"bundle\.sha512"/, "secondary validator must not own the bundle digest path");
  });

  test("release-integrity helper is algorithm-agnostic and lives outside WWEP protocol code", () => {
    assert.doesNotMatch(read("packages/mcp/src/canonical.ts"), /sha512|INTEGRITY_POLICY/i, "WWEP canonicalization must not own release-integrity helpers");
    assert.match(read("scripts/integrity-policy.ts"), /export function currentIntegrityHex/);
    assert.doesNotMatch(read("scripts/integrity-policy.ts"), /export function sha512Hex/);
    assert.match(read("scripts/gen-manifest.ts"), /currentIntegrityHex/);
    assert.match(read("scripts/gen-plugin-manifest.ts"), /currentIntegrityHex/);
    assert.match(read("packages/mcp/test/sandbox/manifest.test.ts"), /currentIntegrityHex/);
    assert.match(read("packages/mcp/test/sandbox/plugin-manifest.test.ts"), /currentIntegrityHex/);
  });

  test("canvas current integrity is SHA-512 only; SHA-256 remains only in nested source provenance", () => {
    const generator = read("scripts/gen-canvas-brand.ts");
    assert.match(generator, /createHash\(INTEGRITY_POLICY\.currentAlgorithm\)/);
    assert.doesNotMatch(generator, /a\.sha256|createHash\("sha256"\)/, "canvas generator authority must not use SHA-256");
    const source = JSON.parse(read(INTEGRITY_POLICY.sha256Exceptions.provenance.brandSources)) as { note: string; images: { sha512: string; source: { sha256: string } }[]; fonts: { sha512: string }[] };
    assert.match(source.note, /SHA-512 as the only current integrity authority/i);
    assert.doesNotMatch(JSON.stringify(source.images.map((asset) => ({ ...asset, source: undefined }))), /sha256/i, "derived local image records must not carry SHA-256");
    assert.doesNotMatch(JSON.stringify(source.fonts), /sha256/i, "local font records must not carry SHA-256");
    for (const asset of [...source.images, ...source.fonts]) assert.match(asset.sha512, SHA512_HEX);
    for (const image of source.images) assert.match(image.source.sha256, SHA256_HEX);
    const canvasRegression = read("packages/mcp/test/canvas/design.test.ts");
    assert.match(canvasRegression, /createHash\("sha512"\)/);
    assert.doesNotMatch(canvasRegression, /createHash\("sha256"\)|\.sha256\b/, "canvas byte-for-byte regression must use SHA-512 only");
  });

  test("historical release checksums are namespaced and cannot masquerade as current state", () => {
    assert.equal(INTEGRITY_POLICY.sha256Exceptions.historical.pluginV030, "security/history/v0.3.0/plugin-artifact.sha256");
    assert.ok(!existsSync(`${ROOT}security/plugin-artifact.sha256`), "no ambiguous top-level historical SHA-256 record");
    const archived = recordedDigest(read(INTEGRITY_POLICY.sha256Exceptions.historical.pluginV030));
    assert.match(archived, SHA256_HEX);
    assert.ok(read("docs/RELEASE_V0.3.0.md").includes(`\`${archived}\``), "immutable release document retains the published digest value");
  });

  test("historical runbooks stay historical and current MCPB docs state the two-hash boundary", () => {
    const flip = read("docs/PUBLIC_VISIBILITY_FLIP_CHECKLIST.md");
    assert.match(flip, /> \*\*Historical record\.\*\*/);
    assert.match(flip, /Wallet-Wall\/walletwallrus-copilot/);
    assert.match(flip, /Compare the four SHA-256 values with step 1\./);

    const mcpb = read("docs/MCPB.md");
    assert.match(mcpb, /WalletWall integrity fingerprint \| `security\/mcpb\.sha512`/);
    assert.match(mcpb, /MCP Registry compatibility digest \| `security\/mcpb\.sha256`/);
    assert.match(mcpb, /retained only for the Registry `fileSha256` field/);
  });
});

// Regression controls for the scans above, run on throwaway Git checkouts shaped like this one. A local build must not
// fail the policy, and nothing Git tracks or could stage may slip past it.
describe("integrity policy scans: local build output is not a repository file, everything else is", () => {
  // Assembled at run time so that this file is not itself a SHA-256 computation site.
  const COMPUTES = `export const id = (bytes: Uint8Array): string => createHash(${JSON.stringify(["sha", "256"].join(""))}).update(bytes).digest("hex");\n`;
  type Row = { path: string; git: "tracked" | "force-added" | "untracked"; scanned: boolean; why: string };
  // In a checkout whose .gitignore ignores dist/, as this repository's does.
  const IGNORING_DIST: readonly Row[] = [
    { path: "dist/claude-directory/server/walletwall-mcp.mjs", git: "untracked", scanned: false, why: "left behind by npm run build:claude-directory" },
    { path: "dist/wallprint-public/wallprint/resolver.mjs", git: "untracked", scanned: false, why: "left behind by npm run build:wallprint-public" },
    { path: "dist/claude-directory/server/committed.mjs", git: "force-added", scanned: true, why: "Git tracks it, so it is a repository file wherever it lives" },
    { path: "dist/scratch.mjs", git: "untracked", scanned: true, why: "ignored, but not a declared build output" },
    { path: "packages/mcp/src/digest.ts", git: "untracked", scanned: true, why: "new source not yet added to Git" },
    { path: "plugin/server/digest.mjs", git: "untracked", scanned: true, why: "release payload not yet added to Git" },
    { path: "packages/mcp/src/canonical.ts", git: "tracked", scanned: true, why: "tracked source" },
  ];
  // In a checkout whose rules do not ignore dist/: nothing there is disposable.
  const NOT_IGNORING_DIST: readonly Row[] = [
    { path: "dist/claude-directory/server/walletwall-mcp.mjs", git: "untracked", scanned: true, why: "Git would stage it, so it is not disposable" },
  ];

  const runs: ReturnType<typeof createOwnedRun>[] = [];
  after(() => {
    for (const r of runs) r.dispose();
  });
  // Git answers as it would in a clean CI checkout: no system or user configuration, no global ignore file and no GIT_*
  // variable inherited from a hook. A contributor's own global ignore of dist/ must not change these answers.
  let env: NodeJS.ProcessEnv = {};
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const checkout = (dir: string, gitignore: string, rows: readonly Row[], extra: Record<string, string> = {}): string => {
    git(dir, "init", "-q");
    writeFileSync(join(dir, ".gitignore"), gitignore);
    const files = [...rows.map((row) => [row.path, COMPUTES] as const), ...Object.entries(extra)];
    for (const [path, text] of files) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    for (const row of rows) if (row.git !== "untracked") git(dir, "add", ...(row.git === "force-added" ? ["--force"] : []), "--", row.path);
    return dir;
  };
  let ignoringDist = "";
  let notIgnoringDist = "";
  before(() => {
    const run = createOwnedRun();
    runs.push(run);
    const empty = run.path("empty");
    writeFileSync(empty, "");
    env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_"))),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: empty,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.excludesFile",
      GIT_CONFIG_VALUE_0: empty,
    };
    ignoringDist = checkout(run.mkdir("ignoring-dist"), "dist/\n", IGNORING_DIST, {
      "security/mcpb.sha256": `${"0".repeat(64)}  walletwall.mcpb\n`,
      "security/stray.sha256": `${"1".repeat(64)}  stray.bin\n`,
    });
    git(ignoringDist, "add", "--", "security/mcpb.sha256");
    notIgnoringDist = checkout(run.mkdir("not-ignoring-dist"), "", NOT_IGNORING_DIST);
  });

  for (const [rules, rows, dir] of [["dist/ ignored", IGNORING_DIST, () => ignoringDist], ["dist/ not ignored", NOT_IGNORING_DIST, () => notIgnoringDist]] as const) {
    for (const row of rows) {
      test(`${rules}: ${row.git} ${row.path} is ${row.scanned ? "scanned" : "skipped"} (${row.why})`, () => {
        // The file computes SHA-256, so only the build-output rule can keep it out of the answer.
        assert.match(readFileSync(join(dir(), row.path), "utf8"), SHA256_COMPUTATION);
        assert.equal(sha256ComputationSites(dir(), env).includes(row.path), row.scanned);
      });
    }
  }

  test("dist/ ignored: the complete answer lists every tracked or stageable site and nothing else", () => {
    assert.deepEqual(sha256ComputationSites(ignoringDist, env), [
      "dist/claude-directory/server/committed.mjs",
      "dist/scratch.mjs",
      "packages/mcp/src/canonical.ts",
      "packages/mcp/src/digest.ts",
      "plugin/server/digest.mjs",
    ]);
  });

  test("an untracked SHA-256 record in security/ still breaks the closed set", () => {
    assert.deepEqual(sha256Records(ignoringDist), ["security/mcpb.sha256", "security/stray.sha256"]);
  });

  test("every declared build output is ignored by this repository's own rules, so the skip can never reach source", () => {
    for (const output of DISPOSABLE_BUILD_OUTPUTS) {
      // --no-index asks the ignore rules themselves; without it Git answers from the index (tracked means "not ignored").
      assert.doesNotThrow(() => execFileSync("git", ["check-ignore", "--no-index", "-q", "--", `${output}probe.mjs`], { cwd: ROOT, stdio: "ignore" }), output);
    }
  });
});
