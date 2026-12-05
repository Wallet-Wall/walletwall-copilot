/**
 * L6 test harness for WWIP 0.1: a driver that performs a run procedure's effects exactly as the command line does, a
 * fault-injecting construction of the file-system adapter, a declarative scope builder and a command-line runner.
 * Tests that use the fault-injecting adapter certify the core and the adapter logic, never the shipped path (DL-4);
 * the shipped path is exercised by running scripts/evidence-verify.ts as a child process.
 */

import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERIFIER } from "../../src/core/constants.ts";
import { INTERRUPTED, type Effect, type Observation } from "../../src/core/observations.ts";
import type { RunGenerator, RunOutcome } from "../../src/core/run.ts";
import { createAdapterForTests, createProductionAdapter, type Adapter, type FsOps, type Handle, type PathArg, type ReceiptFile, type Stats } from "../../src/node/fs-adapter.ts";
import { performIdentity } from "../../src/node/identity.ts";
import { createOwnedRun } from "../../../mcp/test/support/owned-temp.ts";

export const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
export const CLI = join(ROOT, "scripts", "evidence-verify.ts");
export const WINDOWS = process.platform === "win32";
export const PLATFORM = WINDOWS ? ("WINDOWS" as const) : ("POSIX" as const);
export { VERIFIER };
export const CHECKED_AT = "2026-12-05T00:00:00Z";

export interface DriveOptions {
  readonly adapter?: Adapter;
  /** Request an interrupt just before the effect for which this returns true. */
  readonly interruptBefore?: (effect: Effect, index: number) => boolean;
  /** Request an interrupt just after the effect for which this returns true was performed. */
  readonly interruptAfter?: (effect: Effect, index: number) => boolean;
  readonly controller?: AbortController;
}

/** Perform every effect of a run procedure, in order, like scripts/evidence-verify.ts (the L5 loop). */
export async function drive(run: RunGenerator, o: DriveOptions = {}): Promise<{ outcome: RunOutcome; effects: Effect[] }> {
  const adapter = o.adapter ?? createProductionAdapter();
  const controller = o.controller ?? new AbortController();
  const effects: Effect[] = [];
  let step = run.next();
  while (!step.done) {
    const e = step.value;
    const index = effects.length;
    effects.push(e);
    if (o.interruptBefore?.(e, index)) controller.abort();
    let observation: Observation;
    if (e.interruptible && controller.signal.aborted) observation = INTERRUPTED;
    else {
      observation = e.layer === "identity" ? performIdentity(e) : await adapter.perform(e, controller.signal);
      if (o.interruptAfter?.(e, index)) controller.abort();
      if (e.interruptible && controller.signal.aborted) observation = INTERRUPTED;
    }
    step = run.next(observation);
  }
  return { outcome: step.value, effects };
}

export const sha512 = (b: string | Uint8Array): string => createHash("sha512").update(b).digest("hex");
/**
 * SHA-256 compatibility values (A-4) for the contents the suites declare one for. They were computed independently
 * with coreutils sha256sum, so the suites never compute SHA-256 themselves: the repository's integrity-policy guard
 * classifies every SHA-256 computation site, and the only WWIP one is the adapter's compatibility check.
 */
const SHA256_KNOWN_ANSWERS: Readonly<Record<string, string>> = {
  a: "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb",
  x: "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881",
  y: "a1fce4363854ff888cff4b8e7875d600c2682390412a8cf79b37d0b11148b0fa",
  same: "0967115f2813a3541eaef77de9d9d5773f1c0c04314b0bbfe4ff3b3b1c55b5d5",
  "alpha\n": "b6a98d9ce9a2d9149288fa3df42d377c3e42737afdcdaf714e33c0a100b51060",
};
export function sha256(content: string | Uint8Array): string {
  const known = typeof content === "string" ? SHA256_KNOWN_ANSWERS[content] : undefined;
  if (known === undefined) throw new Error("no recorded SHA-256 known answer for this test content; add one computed with sha256sum");
  return known;
}

/** A declarative scope: a string or bytes is a file, an object a directory, { link } a symbolic link or junction. */
export type Tree = { [name: string]: string | Uint8Array | Tree | { readonly link: string } };

export interface Fixture {
  readonly base: string;
  readonly root: string;
  readonly out: string;
  cleanup(): void;
}

export function makeTree(dir: string, tree: Tree): void {
  mkdirSync(dir, { recursive: true });
  for (const [name, v] of Object.entries(tree)) {
    const p = join(dir, name);
    if (typeof v === "string" || v instanceof Uint8Array) writeFileSync(p, v);
    else if ("link" in v && typeof v.link === "string") symlinkSync(v.link, p, WINDOWS ? "junction" : undefined);
    else makeTree(p, v);
  }
}

/** A fixture: base/scope (the tree) and base/out (outside the scope, for receipts and manifests). */
export function fixture(tree: Tree): Fixture {
  const tempRun = createOwnedRun();
  const base = tempRun.dir;
  const root = join(base, "scope");
  const out = join(base, "out");
  makeTree(root, tree);
  mkdirSync(out);
  return { base, root, out, cleanup: () => tempRun.dispose() };
}

export interface Declared {
  readonly path: string;
  readonly content: string | Uint8Array;
  readonly sha256?: boolean;
  /** Override the declared size or digests (to provoke a difference). */
  readonly bytes?: string;
  readonly sha512?: string;
}

export function manifestValue(files: readonly Declared[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "walletwall.integrity.manifest",
    manifestVersion: "0.1",
    subject: { kind: "RELEASE", id: "test-scope" },
    files: files.map((f) => ({
      path: f.path,
      bytes: f.bytes ?? Buffer.byteLength(f.content).toString(),
      sha512: f.sha512 ?? sha512(f.content),
      ...(f.sha256 ? { sha256: sha256(f.content) } : {}),
    })),
    ...extra,
  };
}

export function writeManifest(path: string, value: unknown): string {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

export interface CliRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export function runCli(args: readonly string[], options: SpawnSyncOptions = {}): CliRun {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 60000, ...options });
  return { code: r.status, stdout: String(r.stdout ?? ""), stderr: String(r.stderr ?? "") };
}

/** Run the command line with --json and parse its one result. */
export function runJson(args: readonly string[]): CliRun & { json: Record<string, unknown> | null } {
  const r = runCli([...args, "--json"]);
  return { ...r, json: r.stdout.endsWith("\n") && r.stdout.length > 1 ? (JSON.parse(r.stdout) as Record<string, unknown>) : null };
}

/**
 * A test build: a copy of the command line and every source it loads, in a temporary directory with the same relative
 * layout, with text replacements applied. It provokes conditions the shipped code cannot be made to show (an internal
 * error, a failed write, another vector pin) without any injection seam in the shipped code. Returns the copy's CLI.
 */
export function testBuild(replacements: readonly { file: string; from: string; to: string }[], extraFiles: Record<string, string | Uint8Array> = {}): { cli: string; dir: string; cleanup(): void } {
  const tempRun = createOwnedRun();
  const dir = tempRun.dir;
  const copy = (rel: string): void => {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    cpSync(join(ROOT, rel), join(dir, rel), { recursive: true });
  };
  for (const rel of ["scripts/evidence-verify.ts", "packages/evidence-integrity/src", "packages/mcp/src/canonical.ts", "packages/mcp/src/errors.ts", "packages/mcp/src/preimage.ts", "packages/mcp/src/wallprint/strict-json.ts", "conformance/wwip-vectors-0.1.json"]) copy(rel);
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  for (const r of replacements) {
    const p = join(dir, r.file);
    const text = readFileSync(p, "utf8");
    if (!text.includes(r.from)) throw new Error(`test build: ${r.file} does not contain the text to replace`);
    writeFileSync(p, text.replace(r.from, r.to));
  }
  for (const [rel, content] of Object.entries(extraFiles)) writeFileSync(join(dir, rel), content);
  return { cli: join(dir, "scripts", "evidence-verify.ts"), dir, cleanup: () => tempRun.dispose() };
}

export function runBuild(cli: string, args: readonly string[], options: SpawnSyncOptions = {}): CliRun {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 60000, ...options });
  return { code: r.status, stdout: String(r.stdout ?? ""), stderr: String(r.stderr ?? "") };
}

// ---------------------------------------------------------------------------------------------------------------
// Fault injection over the adapter's primitive operations.

export type OpName = "lstat" | "stat" | "realpath" | "openRead" | "createExclusive" | "readNames" | "handleStat" | "read" | "writeAll" | "sync" | "truncate" | "close";

export interface FaultContext {
  readonly op: OpName;
  /** The path as text (Buffer paths decoded as UTF-8 with "/" separators), for matching. */
  readonly path: string;
  /** How many times this op was called on this path before (0 for the first call). */
  readonly n: number;
}

export interface FaultPlan {
  /** Every operation, in order, as "op path". */
  readonly log?: string[];
  /** Throw this error instead of performing the operation. */
  readonly fail?: (c: FaultContext) => Error | null;
  /** Replace the stats an lstat, stat or handle stat returned. */
  readonly stats?: (c: FaultContext, s: Stats) => Stats;
  /** Reorder or change a directory listing. */
  readonly names?: (c: FaultContext, names: Uint8Array[]) => Uint8Array[];
  /** Run something (for example modify a file) just before the operation. */
  readonly before?: (c: FaultContext) => void;
  /** Count bytes and chunk sizes of reads. */
  readonly reads?: { path: string; length: number }[];
  /** Replace the real path a realpath returned. */
  readonly realpath?: (c: FaultContext, real: Uint8Array) => Uint8Array;
  /** Synthetic entries: stats returned without asking the file system (undefined: perform the real call). */
  readonly fakeLstat?: (c: FaultContext) => Stats | undefined;
  /** Synthetic directory listings (undefined: perform the real call). */
  readonly fakeNames?: (c: FaultContext) => Uint8Array[] | undefined;
}

export function pathText(p: PathArg): string {
  return (typeof p === "string" ? p : Buffer.from(p).toString("utf8")).replaceAll("\\", "/");
}

export const errno = (code: string): Error => Object.assign(new Error(`injected ${code}`), { code });

/** Synthetic stats of a regular file or directory (for fakeLstat). */
export function fakeStats(type: "file" | "dir", ino: bigint, dev = 1n): Stats {
  return { dev, ino, size: 0n, nlink: 1n, mtimeNs: 0n, ctimeNs: 0n, isFile: () => type === "file", isDirectory: () => type === "dir", isSymbolicLink: () => false };
}

export function withStats(s: Stats, change: Partial<Pick<Stats, "dev" | "ino" | "size" | "nlink" | "mtimeNs" | "ctimeNs">> & { type?: "file" | "dir" | "link" | "other" }): Stats {
  const isFile = change.type === undefined ? s.isFile() : change.type === "file";
  const isDir = change.type === undefined ? s.isDirectory() : change.type === "dir";
  const isLink = change.type === undefined ? s.isSymbolicLink() : change.type === "link";
  return {
    dev: change.dev ?? s.dev, ino: change.ino ?? s.ino, size: change.size ?? s.size, nlink: change.nlink ?? s.nlink,
    mtimeNs: change.mtimeNs ?? s.mtimeNs, ctimeNs: change.ctimeNs ?? s.ctimeNs,
    isFile: () => isFile, isDirectory: () => isDir, isSymbolicLink: () => isLink,
  };
}

/** The fault-injecting construction of the adapter (L4 internal; never reachable from the command line). */
export function faultyAdapter(plan: FaultPlan): Adapter {
  return createAdapterForTests((real: FsOps): FsOps => {
    const counts = new Map<string, number>();
    const ctx = (op: OpName, p: PathArg): FaultContext => {
      const path = pathText(p);
      const key = `${op} ${path}`;
      const n = counts.get(key) ?? 0;
      counts.set(key, n + 1);
      plan.log?.push(key);
      return { op, path, n };
    };
    const guard = <T>(c: FaultContext, f: () => Promise<T>): Promise<T> => {
      plan.before?.(c);
      const e = plan.fail?.(c) ?? null;
      return e === null ? f() : Promise.reject(e);
    };
    const handle = (p: PathArg, h: Handle): Handle => ({
      stat: () => {
        const c = ctx("handleStat", p);
        return guard(c, async () => {
          const s = await h.stat();
          return plan.stats ? plan.stats(c, s) : s;
        });
      },
      read: (buffer, length, position) => {
        const c = ctx("read", p);
        return guard(c, async () => {
          const n = await h.read(buffer, length, position);
          plan.reads?.push({ path: c.path, length });
          return n;
        });
      },
      close: () => h.close(),
    });
    const guardSync = <T>(c: FaultContext, f: () => T): T => {
      plan.before?.(c);
      const e = plan.fail?.(c) ?? null;
      if (e !== null) throw e;
      return f();
    };
    const receiptFile = (p: PathArg, rf: ReceiptFile): ReceiptFile => ({
      writeAll: (bytes) => guardSync(ctx("writeAll", p), () => rf.writeAll(bytes)),
      sync: () => guardSync(ctx("sync", p), () => rf.sync()),
      truncate: () => guardSync(ctx("truncate", p), () => rf.truncate()),
      // An injected close failure still releases the descriptor first, as a failed POSIX close does.
      close: () => {
        const c = ctx("close", p);
        plan.before?.(c);
        rf.close();
        const e = plan.fail?.(c) ?? null;
        if (e !== null) throw e;
      },
    });
    return {
      windows: real.windows,
      lstat: (p) => {
        const c = ctx("lstat", p);
        return guard(c, async () => {
          const fake = plan.fakeLstat?.(c);
          if (fake !== undefined) return fake;
          return plan.stats ? plan.stats(c, await real.lstat(p)) : real.lstat(p);
        });
      },
      stat: (p) => {
        const c = ctx("stat", p);
        return guard(c, async () => (plan.stats ? plan.stats(c, await real.stat(p)) : real.stat(p)));
      },
      realpath: (p) => {
        const c = ctx("realpath", p);
        return guard(c, async () => (plan.realpath ? plan.realpath(c, await real.realpath(p)) : real.realpath(p)));
      },
      openRead: (p) => guard(ctx("openRead", p), async () => handle(p, await real.openRead(p))),
      createExclusiveSync: (p) => guardSync(ctx("createExclusive", p), () => receiptFile(p, real.createExclusiveSync(p))),
      readNames: (p, max) => {
        const c = ctx("readNames", p);
        return guard(c, async () => {
          const fake = plan.fakeNames?.(c);
          if (fake !== undefined) return fake.slice(0, max + 1);
          return plan.names ? plan.names(c, await real.readNames(p, max)) : real.readNames(p, max);
        });
      },
    };
  });
}
