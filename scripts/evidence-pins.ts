/**
 * evidence-pins: checks several evidence packages against a pin list by running the offline verifier of the WalletWall
 * Integrity Profile (WWIP) 0.1 once per entry. Tooling above the verifier, not part of WWIP 0.1 (its command set,
 * section 16.1, is closed and unchanged). Experimental, pre-release and unaudited.
 *
 * This file computes and compares no digest and reads no package file. It reads the pin list, lists the directories on
 * each pinned path, starts `scripts/evidence-verify.ts check --manifest <path> --root <dir> --expect-manifest <pin>
 * --json` as a child process for each entry, and reports what that process returned. It writes no file and opens no
 * network connection. The rules it applies are the pure functions of packages/evidence-integrity/src/core/pins.ts.
 *
 *   node scripts/evidence-pins.ts --help
 */

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, fstatSync, lstatSync, opendirSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { identityEqual, type Identity } from "../packages/evidence-integrity/src/core/observations.ts";
import { combineExit } from "../packages/evidence-integrity/src/core/outcome.ts";
import {
  PIN_LIMITS, admitPinList, entryReport, isInsideOrEqual, outsideByIdentity, parsePinsCommandLine, pinsHelpText, pinsVersionText, readVerifierRun, renderPinsReport, setReport, stoppedReport,
  type EntryReport, type EntryRun, type PinEntry, type PinsCode, type PinsInvocation, type PinsReport,
} from "../packages/evidence-integrity/src/core/pins.ts";
import { canonicalize } from "../packages/mcp/src/canonical.ts";

const NAME = "evidence-pins";
const VERIFIER_CLI = join(import.meta.dirname, "evidence-verify.ts");
const PLATFORM = process.platform === "win32" ? "WINDOWS" : "POSIX";
const ENCODER = new TextEncoder();
/** The signals this tool and the verifier treat as an interrupt or termination request (LC-5). */
const REQUEST_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"];
/** The exit status Windows gives a process that a console Ctrl+C or Ctrl+Break ended before it installed a handler. */
const WINDOWS_CONTROL_C_EXIT = 0xc000013a;

let requests = 0;
let running: ChildProcess | null = null;

/**
 * The first interrupt or termination request lets the entry in flight finish and starts no further entry; the verifier
 * handles its own request (LC-5) when the request reached it too. A second request ends this process at once.
 */
function onSignal(): void {
  requests++;
  if (requests >= 2) {
    running?.kill();
    process.exit(130);
  }
}

function diagnostic(line: string): void {
  process.stderr.write(`${NAME}: ${line}\n`);
}

let stdoutFailed = false;
process.stdout.on("error", () => {
  stdoutFailed = true;
});

function writeStdout(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    process.stdout.write(text, (err) => resolve((err === null || err === undefined) && !stdoutFailed));
  });
}

const errorCode = (e: unknown): string => (typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : "");
const missing = (e: unknown): boolean => ["ENOENT", "ENOTDIR"].includes(errorCode(e));
/** A file index of 0 is no identity (the profile's ID-2). */
const idOf = (s: { readonly dev: bigint; readonly ino: bigint }): Identity | null => (s.ino === 0n ? null : { dev: s.dev, ino: s.ino });

type Acquired<T> = { ok: true; value: T } | { ok: false; code: PinsCode };

/** The base directory's real path. The base is the operator's own argument, so a link in it is resolved, not refused. */
function acquireBase(base: string): Acquired<string> {
  let real: string;
  try {
    real = realpathSync.native(base);
  } catch {
    return { ok: false, code: "BASE_NOT_FOUND" };
  }
  try {
    if (!lstatSync(real).isDirectory()) return { ok: false, code: "BASE_NOT_DIRECTORY" };
  } catch {
    return { ok: false, code: "BASE_NOT_FOUND" };
  }
  return { ok: true, value: real };
}

/**
 * Whether the pin list can be shown to lie outside the base: its real path is not the base's or below it, and no
 * directory above it is the base by device and file number (one directory can be reached under two paths). Anything
 * that cannot be established is "not outside". A hard link to the list from inside the base cannot be seen here.
 */
function pinsOutsideBase(realPins: string, realBase: string): boolean {
  if (isInsideOrEqual(realPins, realBase, PLATFORM)) return false;
  try {
    const base = idOf(lstatSync(realBase, { bigint: true }));
    const ancestors: (Identity | null)[] = [];
    for (let dir = dirname(realPins); ; dir = dirname(dir)) {
      ancestors.push(idOf(lstatSync(dir, { bigint: true })));
      if (dirname(dir) === dir) break;
    }
    return outsideByIdentity(base, ancestors);
  } catch {
    return false;
  }
}

/**
 * The pin list's bytes. It must be a regular file and not a link; it is read through one descriptor, which must be
 * shown to be the file that was inspected (an unavailable identity is not shown), and never past the size limit. Not
 * race-free: a file replaced between the inspection and the read is detected only by its device or file number.
 */
function acquirePins(path: string): Acquired<Uint8Array> {
  let before;
  try {
    before = lstatSync(path, { bigint: true });
  } catch (e) {
    return { ok: false, code: missing(e) ? "PINS_NOT_FOUND" : "PINS_UNREADABLE" };
  }
  if (!before.isFile()) return { ok: false, code: "PINS_NOT_REGULAR" };
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (e) {
    return { ok: false, code: missing(e) ? "PINS_NOT_FOUND" : "PINS_UNREADABLE" };
  }
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !identityEqual(idOf(before), idOf(opened))) return { ok: false, code: "PINS_CHANGED_DURING_READ" };
    if (opened.size > BigInt(PIN_LIMITS.listBytes)) return { ok: false, code: "PINS_TOO_LARGE" };
    const buffer = new Uint8Array(PIN_LIMITS.listBytes + 1);
    let length = 0;
    for (;;) {
      const n = readSync(fd, buffer, length, buffer.length - length, null);
      if (n === 0) break;
      length += n;
      if (length > PIN_LIMITS.listBytes) return { ok: false, code: "PINS_TOO_LARGE" };
    }
    return { ok: true, value: buffer.subarray(0, length) };
  } catch {
    return { ok: false, code: "PINS_UNREADABLE" };
  } finally {
    closeSync(fd);
  }
}

type Listed = "DIRECTORY" | "LINK" | "OTHER" | "ABSENT" | "ALIASED" | "UNLISTABLE";

/**
 * How `dir` lists `name`: found by reading the directory and comparing names exactly, never by asking the operating
 * system to resolve the name (the profile's I-13, applied to the pinned path). ALIASED means the directory lists no
 * entry of that name and the operating system resolves it all the same: another spelling stands for it, for example
 * one that differs in case. The directory is read entry by entry, in full when the name is not found.
 */
function listed(dir: string, name: string): Listed {
  let handle;
  try {
    handle = opendirSync(dir);
  } catch {
    return "UNLISTABLE";
  }
  try {
    for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
      if (entry.name === name) return entry.isSymbolicLink() ? "LINK" : entry.isDirectory() ? "DIRECTORY" : "OTHER";
    }
  } catch {
    return "UNLISTABLE";
  } finally {
    handle.closeSync();
  }
  try {
    lstatSync(join(dir, name));
    return "ALIASED";
  } catch (e) {
    return missing(e) ? "ABSENT" : "UNLISTABLE";
  }
}

/**
 * Run the offline verifier once and collect its exit status, the signal that ended it (if one did) and its standard
 * output. Its diagnostics pass through.
 */
function runVerifier(args: readonly string[]): Promise<{ status: number | null; signal: string | null; stdout: Uint8Array }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [VERIFIER_CLI, ...args], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    running = child;
    const chunks: Uint8Array[] = [];
    let size = 0;
    let overflow = false;
    child.stdout.on("data", (chunk: Uint8Array) => {
      size += chunk.length;
      if (size > PIN_LIMITS.resultBytes) {
        overflow = true;
        child.kill();
      } else chunks.push(chunk);
    });
    const done = (status: number | null, signal: string | null): void => {
      if (running === child) running = null;
      if (overflow) return resolve({ status: null, signal: null, stdout: new Uint8Array(0) });
      const stdout = new Uint8Array(size);
      let offset = 0;
      for (const c of chunks) {
        stdout.set(c, offset);
        offset += c.length;
      }
      resolve({ status, signal, stdout });
    };
    child.on("error", () => done(null, null));
    child.on("close", (code, signal) => done(code, signal));
  });
}

async function checkEntry(realBase: string, entry: PinEntry): Promise<EntryRun> {
  // The package root and the manifest must be listed, directory by directory from the base, under exactly the pinned
  // names, with no link or junction on the way. A segment that does not exist, or is not a directory, is left to the
  // verifier, which reports the missing or refused input itself; so is a manifest that is a link.
  const unconfirmed: EntryRun = { exit: 2, condition: "PINNED_PATH_NOT_CONFIRMED", result: null };
  let dir = realBase;
  let reached = true;
  for (const segment of entry.root) {
    const kind = listed(dir, segment);
    if (kind === "LINK" || kind === "ALIASED" || kind === "UNLISTABLE") return unconfirmed;
    if (kind !== "DIRECTORY") {
      reached = false;
      break;
    }
    dir = join(dir, segment);
  }
  if (reached) {
    const kind = listed(dir, entry.manifest);
    if (kind === "ALIASED" || kind === "UNLISTABLE") return unconfirmed;
  }
  const root = entry.root.length === 0 ? realBase : join(realBase, ...entry.root);
  const run = await runVerifier(["check", "--manifest", join(root, entry.manifest), "--root", root, "--expect-manifest", entry.identity, "--json"]);
  // A request that reaches a verifier still starting up ends it before it can report. That entry was interrupted, not
  // failed: with a request received here too, it is NOT_RUN. Without one, a verifier that ended this way has failed.
  const endedByRequest = (run.status === null && run.signal !== null && REQUEST_SIGNALS.includes(run.signal)) || run.status === WINDOWS_CONTROL_C_EXIT;
  if (requests > 0 && endedByRequest) return { exit: 130, condition: "NOT_RUN", result: null };
  const taken = readVerifierRun(run.status, run.stdout);
  // OC-1: the verifier's output is exactly the canonical text of its result and one LF. Output that parses but is not
  // that text is not the verifier's, and the report would not hold what was written.
  if (taken.result !== null) {
    let canonical: Uint8Array | null;
    try {
      canonical = ENCODER.encode(`${canonicalize(taken.result)}\n`);
    } catch {
      canonical = null;
    }
    if (canonical === null || Buffer.compare(canonical, run.stdout) !== 0) return { exit: 70, condition: "VERIFIER_FAILED", result: null };
  }
  return taken;
}

async function check(inv: Extract<PinsInvocation, { kind: "check" }>): Promise<PinsReport> {
  const stopped = (code: PinsCode, read: boolean): PinsReport => stoppedReport({ code, reason: null, pathReason: null, line: null }, read);
  const base = acquireBase(inv.base);
  if (!base.ok) return stopped(base.code, false);
  // The pin list is the trusted record and the base is the material being checked: a list that lies inside the base,
  // or that cannot be shown to lie outside it, is refused before a byte of it is read.
  let realPins: string;
  try {
    realPins = realpathSync.native(inv.pins);
  } catch (e) {
    return stopped(missing(e) ? "PINS_NOT_FOUND" : "PINS_UNREADABLE", false);
  }
  if (!pinsOutsideBase(realPins, base.value)) return stopped("PINS_INSIDE_BASE", false);
  const pins = acquirePins(inv.pins);
  if (!pins.ok) return stopped(pins.code, false);
  const admission = admitPinList(pins.value);
  if (!admission.ok) return stoppedReport(admission.error, true);
  const entries: EntryReport[] = [];
  for (const entry of admission.entries) {
    const run: EntryRun = requests > 0 ? { exit: 130, condition: "NOT_RUN", result: null } : await checkEntry(base.value, entry);
    entries.push(entryReport(entry, run));
  }
  return setReport(entries);
}

async function main(): Promise<void> {
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.on(s, onSignal);
  try {
    const inv = parsePinsCommandLine(process.argv.slice(2));
    if (inv.kind === "usage") {
      diagnostic(`usage error ${inv.code}; run '${NAME} --help'`);
      process.exitCode = 64;
      return;
    }
    if (inv.kind === "help" || inv.kind === "version") {
      const ok = await writeStdout(inv.kind === "help" ? pinsHelpText(NAME) : pinsVersionText(NAME));
      process.exitCode = ok ? 0 : 73;
      return;
    }
    const report = await check(inv);
    const written = await writeStdout(inv.json ? `${canonicalize(report)}\n` : renderPinsReport(report));
    if (!written) diagnostic(`STDOUT_WRITE_FAILED exit=${report.exit}`);
    process.exitCode = written ? Number(report.exit) : combineExit([Number(report.exit), 73]);
  } catch {
    diagnostic("INTERNAL_ERROR: the implementation failed; no result is claimed");
    process.exitCode = 70;
  }
}

await main();
