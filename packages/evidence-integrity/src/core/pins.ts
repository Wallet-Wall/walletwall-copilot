/**
 * Pin lists and the pinned-set report of scripts/evidence-pins.ts: tooling above the offline verifier, not part of
 * WWIP 0.1. A pin list is a text file its holder keeps outside the material being checked. Each line names one
 * manifest by its path below a base directory and gives the manifest identity the holder expects. A pin list is not a
 * WWIP 0.1 object, it has no identity, and nothing here adds a rule to the profile.
 *
 * Nothing in this module or in the tool computes or compares a digest. The tool runs the offline verifier once per
 * entry (`check --manifest --root --expect-manifest`), and this module admits the list, parses the tool's closed command
 * line, cross-checks what the verifier returned against its own exit code, and assembles the report. There is no
 * aggregate "verified" value (invariant I-1): every entry keeps the verifier's own result, and the set's exit code is
 * the profile's EX-2 precedence over the entries' exit codes. Pure.
 */

import type { UsageCode } from "./cli.ts";
import type { Platform } from "./expectation.ts";
import { asciiFold, relPathReason } from "./grammar.ts";
import { renderResult } from "./human.ts";
import type { ResultObject } from "./objects.ts";
import { identityAvailable, identityEqual, type Identity } from "./observations.ts";
import { combineExit, EXIT_CODES, EXIT_PRECEDENCE } from "./outcome.ts";
import { decodeText, hasLoneSurrogate, parseJsonText } from "./text.ts";
import type { Outcome, PathReason } from "./vocabulary.ts";

export const PINS_TOOL = { name: "walletwall-evidence-pins", version: "0.1.0" } as const;
export const PINS_REPORT_TYPE = "walletwall.evidence-pins.report";
export const PINS_REPORT_VERSION = "1";

/** Fixed limits: the list's size and entry count, and the largest verifier result the tool reads back. */
export const PIN_LIMITS = { listBytes: 524288, entries: 1000, resultBytes: 67108864 } as const;

export const PINS_DESIGNATION =
  "Experimental, pre-release and unaudited: tooling above the WWIP 0.1 offline verifier, not part of the profile and not a stable or supported release; no independent professional cryptographic review has taken place.";

// ---------------------------------------------------------------------------------------------------------------
// The pin list.

/** Why a pin list, or the base directory it is used with, stopped the run before any entry was checked. */
export type PinsCode =
  | "BASE_NOT_FOUND" | "BASE_NOT_DIRECTORY"
  | "PINS_NOT_FOUND" | "PINS_UNREADABLE" | "PINS_NOT_REGULAR" | "PINS_CHANGED_DURING_READ" | "PINS_INSIDE_BASE"
  | "PINS_TOO_LARGE" | "BOM_NOT_ALLOWED" | "INVALID_UTF8" | "PINS_MALFORMED" | "PINS_TOO_MANY_ENTRIES";

/** The reasons of PINS_MALFORMED, in check order. The first three concern the whole text, the rest one line. */
export type PinsReason = "EMPTY" | "FINAL_NEWLINE" | "CARRIAGE_RETURN" | "EMPTY_LINE" | "DIGEST_LENGTH" | "DIGEST_CHARACTER" | "SEPARATOR" | "PATH" | "DUPLICATE_PATH";

export interface PinsError {
  readonly code: PinsCode;
  readonly reason: PinsReason | null;
  /** The RelPath refusal reason when `reason` is PATH. */
  readonly pathReason: PathReason | null;
  /** The 1-based line the reason concerns, as a decimal string, or null when it concerns the whole list. */
  readonly line: string | null;
}

export interface PinEntry {
  readonly line: string;
  /** The expected manifest identity: 128 characters from 0123456789abcdef. Never written to any output. */
  readonly identity: string;
  /** The manifest's path below the base directory: a WWIP RelPath. */
  readonly path: string;
  /** The segments of the package root below the base directory (empty when the manifest lies in the base itself). */
  readonly root: readonly string[];
  /** The manifest's file name: the last segment of `path`. */
  readonly manifest: string;
}

export type PinListAdmission = { ok: true; entries: readonly PinEntry[] } | { ok: false; error: PinsError };

const HEX_CHAR = /^[0-9a-f]$/;
const refuse = (code: PinsCode): PinListAdmission => ({ ok: false, error: { code, reason: null, pathReason: null, line: null } });
const malformed = (reason: PinsReason, line: number | null, pathReason: PathReason | null = null): PinListAdmission => ({
  ok: false,
  error: { code: "PINS_MALFORMED", reason, pathReason, line: line === null ? null : String(line) },
});

/** A missing input gives exit 66, like the verifier's NO_INPUT; every other code is a refusal, exit 2. */
export function exitForPinsCode(code: PinsCode): number {
  return code === "BASE_NOT_FOUND" || code === "PINS_NOT_FOUND" || code === "PINS_UNREADABLE" ? 66 : 2;
}

/**
 * Admit a pin list. The text is UTF-8 without a byte order mark, every line ends in LF, and each line is
 * `identity SP SP path`: 128 characters from 0123456789abcdef, exactly two spaces, and a WWIP RelPath (section 6.1)
 * naming the manifest below the base directory. Nothing is trimmed, case-converted or repaired; there are no comments
 * and no blank lines. Two lines whose paths are equal after ASCII case folding are refused, because they would name
 * one file on a case-insensitive file system. The first failing line, and its first failing reason, is the error.
 */
export function admitPinList(bytes: Uint8Array): PinListAdmission {
  if (bytes.length > PIN_LIMITS.listBytes) return refuse("PINS_TOO_LARGE");
  const decoded = decodeText(bytes);
  if (!decoded.ok) return refuse(decoded.code);
  const text = decoded.text;
  if (text.length === 0) return malformed("EMPTY", null);
  if (!text.endsWith("\n")) return malformed("FINAL_NEWLINE", null);
  if (text.includes("\r")) return malformed("CARRIAGE_RETURN", null);
  const lines = text.slice(0, -1).split("\n");
  if (lines.length > PIN_LIMITS.entries) return refuse("PINS_TOO_MANY_ENTRIES");
  const seen = new Set<string>();
  const entries: PinEntry[] = [];
  for (const [index, line] of lines.entries()) {
    const n = index + 1;
    if (line.length === 0) return malformed("EMPTY_LINE", n);
    const chars = [...line];
    const space = chars.indexOf(" ");
    const digest = space < 0 ? chars : chars.slice(0, space);
    if (digest.length !== 128) return malformed("DIGEST_LENGTH", n);
    if (!digest.every((c) => HEX_CHAR.test(c))) return malformed("DIGEST_CHARACTER", n);
    if (chars.slice(128, 130).join("") !== "  ") return malformed("SEPARATOR", n);
    const path = chars.slice(130).join("");
    const pathReason = relPathReason(path);
    if (pathReason !== null) return malformed("PATH", n, pathReason);
    const folded = asciiFold(path);
    if (seen.has(folded)) return malformed("DUPLICATE_PATH", n);
    seen.add(folded);
    const segments = path.split("/");
    entries.push({ line: String(n), identity: digest.join(""), path, root: segments.slice(0, -1), manifest: segments[segments.length - 1]! });
  }
  return { ok: true, entries };
}

/**
 * Whether `child` is `parent` or lies below it, comparing real paths as text. On Windows the comparison ignores case
 * and treats "/" as "\", so a path that differs only in case is still reported as inside: the caller refuses on true.
 */
export function isInsideOrEqual(child: string, parent: string, platform: Platform): boolean {
  const sep = platform === "WINDOWS" ? "\\" : "/";
  const norm = (s: string): string => {
    let t = platform === "WINDOWS" ? s.replaceAll("/", "\\").toLowerCase() : s;
    while (t.length > 1 && t.endsWith(sep)) t = t.slice(0, -1);
    return t;
  };
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(p.endsWith(sep) ? p : `${p}${sep}`);
}

/**
 * Whether a pin list can be shown to lie outside the base by identity. `base` is the base directory's identity and
 * `ancestors` the identities of every directory from the list's parent up to the file-system root. The list lies
 * outside only when every one of those identities is available and none is the base's: the verifier's own rule for a
 * receipt path (AX-13 d). A comparison of path text cannot see one directory reached under two paths (a second mount,
 * a share of the same disk); this can, and an unavailable identity is never read as "outside".
 */
export function outsideByIdentity(base: Identity | null, ancestors: readonly (Identity | null)[]): boolean {
  if (!identityAvailable(base) || ancestors.length === 0) return false;
  return ancestors.every((a) => identityAvailable(a) && !identityEqual(a, base));
}

// ---------------------------------------------------------------------------------------------------------------
// The command line (closed).

export type PinsUsageCode = Extract<UsageCode, "UNKNOWN_COMMAND" | "UNKNOWN_OPTION" | "MISSING_ARGUMENT" | "REPEATED_OPTION" | "UNEXPECTED_ARGUMENT" | "ARGUMENT_NOT_REPRESENTABLE">;

export type PinsInvocation =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "usage"; code: PinsUsageCode }
  | { kind: "check"; pins: string; base: string; json: boolean };

const VALUE_OPTIONS = ["--pins", "--base"];
const FLAG_OPTIONS = ["--json"];
/** U+FFFD, built from its code point so this source stays ASCII. */
const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);

/**
 * `check --pins <file> --base <dir> [--json]`, `--help` or `--version`. The checks run in the order of section 16.1 of
 * the profile (1 to 5, then 7), each over the whole command line; options are recognized by their exact spelling only.
 */
export function parsePinsCommandLine(argv: readonly string[]): PinsInvocation {
  const command = argv[0];
  if (command !== "check" && command !== "--help" && command !== "--version") return { kind: "usage", code: "UNKNOWN_COMMAND" };
  const values = command === "check" ? VALUE_OPTIONS : [];
  const flags = command === "check" ? FLAG_OPTIONS : [];
  const options: { name: string; value: string | null; known: boolean }[] = [];
  let operands = 0;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.length > 1 && a.startsWith("-")) {
      if (values.includes(a)) {
        const value = i + 1 < argv.length ? argv[i + 1]! : null;
        if (value !== null) i++;
        options.push({ name: a, value, known: true });
      } else options.push({ name: a, value: null, known: flags.includes(a) });
    } else operands++;
  }
  const names = options.map((o) => o.name);
  if (options.some((o) => !o.known)) return { kind: "usage", code: "UNKNOWN_OPTION" };
  if (options.some((o) => values.includes(o.name) && o.value === null) || values.some((v) => !names.includes(v))) return { kind: "usage", code: "MISSING_ARGUMENT" };
  if (new Set(names).size !== names.length) return { kind: "usage", code: "REPEATED_OPTION" };
  if (operands > 0) return { kind: "usage", code: "UNEXPECTED_ARGUMENT" };
  if (command === "--help") return { kind: "help" };
  if (command === "--version") return { kind: "version" };
  const value = (n: string): string => options.find((o) => o.name === n)!.value!;
  const pins = value("--pins");
  const base = value("--base");
  if ([pins, base].some((p) => p.includes(REPLACEMENT_CHARACTER) || hasLoneSurrogate(p))) return { kind: "usage", code: "ARGUMENT_NOT_REPRESENTABLE" };
  return { kind: "check", pins, base, json: names.includes("--json") };
}

// ---------------------------------------------------------------------------------------------------------------
// One entry: what the verifier returned.

/**
 * Why an entry carries no verifier result of its own, or null when the verifier's result stands.
 *
 * - PINNED_PATH_NOT_CONFIRMED (exit 2): listing each directory from the base did not show the package root and the
 *   manifest under exactly the pinned names (a link or junction on the way, a name the operating system resolves
 *   although the directory lists another spelling, such as one that differs in case, or a directory that could not
 *   be listed); the verifier was not run.
 * - NOT_RUN (exit 130): the set was interrupted before this entry gave a result: it had not started, or the request
 *   ended its verifier before the verifier could report.
 * - VERIFIER_FAILED (exit 70): the verifier gave no usable result, or its exit code and its result disagree.
 */
export type EntryCondition = "PINNED_PATH_NOT_CONFIRMED" | "NOT_RUN" | "VERIFIER_FAILED";

export interface EntryRun {
  readonly exit: number;
  readonly condition: EntryCondition | null;
  /** The verifier's verification result 0.1, exactly as it was parsed, or null. */
  readonly result: Record<string, unknown> | null;
}

const RESULT_TYPE = "walletwall.integrity.verification-result";
const RESULT_NESTING_DEPTH = 16;
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const VERIFIER_FAILED: EntryRun = { exit: 70, condition: "VERIFIER_FAILED", result: null };

/**
 * Read one verifier run back: its exit status and the bytes of its standard output (`--json`, OC-1). The result is
 * taken only when it is one strict-JSON verification result 0.1 of a CHECK_MANIFEST whose outcome has exactly the exit
 * code the process returned (EX-1), whose expectation came from the argument this tool passed, and, for exit 0, which
 * reports the match and a complete scope. The caller also requires the output to be exactly the result's canonical
 * text (OC-1), which needs the canonicalizer and is therefore not checked here. An exit code that no outcome has (64, 70, 73 or any other) therefore never carries a result.
 * Anything else is VERIFIER_FAILED: this function never repairs, guesses or upgrades a run.
 */
export function readVerifierRun(status: number | null, stdout: Uint8Array): EntryRun {
  if (status === null || stdout.length > PIN_LIMITS.resultBytes) return VERIFIER_FAILED;
  const decoded = decodeText(stdout);
  if (!decoded.ok || !decoded.text.endsWith("\n")) return VERIFIER_FAILED;
  const parsed = parseJsonText(decoded.text.slice(0, -1), RESULT_NESTING_DEPTH);
  if (!parsed.ok || !isRecord(parsed.value)) return VERIFIER_FAILED;
  const r = parsed.value;
  if (r["type"] !== RESULT_TYPE || r["resultVersion"] !== "0.1" || r["operation"] !== "CHECK_MANIFEST") return VERIFIER_FAILED;
  const outcome = r["outcome"];
  if (typeof outcome !== "string" || !Object.hasOwn(EXIT_CODES, outcome) || EXIT_CODES[outcome as Outcome] !== status) return VERIFIER_FAILED;
  const expectation = r["expectation"];
  if (!isRecord(expectation) || expectation["source"] !== "ARGUMENT") return VERIFIER_FAILED;
  if (status === 0) {
    // Exit 0 is taken only as what a pinned check means: the manifest admitted, its identity equal to the pin, and the
    // whole declared scope evaluated and complete (assurance case CM_COMPLETE_EXPECTED).
    const assurance = r["assurance"];
    const coverage = r["coverage"];
    const manifest = r["manifest"];
    if (expectation["comparison"] !== "MATCH") return VERIFIER_FAILED;
    if (!isRecord(assurance) || assurance["case"] !== "CM_COMPLETE_EXPECTED") return VERIFIER_FAILED;
    if (!isRecord(coverage) || coverage["scope"] !== "FULL" || coverage["complete"] !== true) return VERIFIER_FAILED;
    if (!isRecord(manifest) || manifest["admission"] !== "ADMITTED") return VERIFIER_FAILED;
  }
  return { exit: status, condition: null, result: r };
}

// ---------------------------------------------------------------------------------------------------------------
// The report.

export interface EntryReport {
  readonly line: string;
  readonly path: string;
  readonly exit: string;
  readonly condition: EntryCondition | null;
  readonly result: Record<string, unknown> | null;
}

export interface PinsReport {
  readonly type: typeof PINS_REPORT_TYPE;
  readonly reportVersion: typeof PINS_REPORT_VERSION;
  readonly tool: typeof PINS_TOOL;
  readonly pins: { readonly admission: "ADMITTED" | "REFUSED" | "NOT_READ"; readonly entries: string | null; readonly error: PinsError | null };
  readonly entries: readonly EntryReport[];
  /** The set's exit code as a decimal string (the report holds no JSON number, like every WWIP object). */
  readonly exit: string;
}

export const entryReport = (entry: PinEntry, run: EntryRun): EntryReport => ({ line: entry.line, path: entry.path, exit: String(run.exit), condition: run.condition, result: run.result });

/** The report of a run that stopped before any entry: the list was not read (admission NOT_READ) or was refused. */
export function stoppedReport(error: PinsError, read: boolean): PinsReport {
  return { type: PINS_REPORT_TYPE, reportVersion: PINS_REPORT_VERSION, tool: PINS_TOOL, pins: { admission: read ? "REFUSED" : "NOT_READ", entries: null, error }, entries: [], exit: String(exitForPinsCode(error.code)) };
}

/**
 * The report of a run over an admitted list. The exit code is EX-2's precedence over the entries' exit codes. The
 * precedence ignores a code it does not list and gives 0 for no code at all, so both are closed here: a set has at
 * least one entry (an admitted list has at least one line), and a code outside EX-2's list is an internal error.
 */
export function setReport(entries: readonly EntryReport[]): PinsReport {
  if (entries.length === 0) throw new Error("a pinned set has at least one entry");
  const codes = entries.map((e) => Number(e.exit));
  const exit = codes.every((c) => (EXIT_PRECEDENCE as readonly number[]).includes(c)) ? combineExit(codes) : 70;
  return { type: PINS_REPORT_TYPE, reportVersion: PINS_REPORT_VERSION, tool: PINS_TOOL, pins: { admission: "ADMITTED", entries: String(entries.length), error: null }, entries, exit: String(exit) };
}

/**
 * Human-readable text. Each entry's result is printed with the verifier's own renderer, so every sentence about what a
 * run establishes is one the profile selected for that result (AS-4); this function adds none of its own. The result
 * is the parsed canonical one, so the two lines of counts list their names in sorted order.
 */
export function renderPinsReport(r: PinsReport): string {
  const lines: string[] = [`Pin list: ${r.pins.admission}${r.pins.entries === null ? "" : `, entries ${r.pins.entries}`}`];
  const e = r.pins.error;
  if (e !== null) lines.push(`Pin list error: ${e.code}${e.reason === null ? "" : ` ${e.reason}`}${e.pathReason === null ? "" : ` ${e.pathReason}`}${e.line === null ? "" : `, line ${e.line}`}`);
  r.entries.forEach((entry, i) => {
    lines.push("", `Entry ${String(i + 1)} of ${String(r.entries.length)}: ${entry.path}`, `Exit: ${entry.exit}${entry.condition === null ? "" : ` (${entry.condition})`}`);
    if (entry.result !== null) lines.push(renderResult(entry.result as unknown as ResultObject, null).trimEnd());
  });
  if (r.entries.length > 0) {
    const tally = new Map<string, number>();
    for (const entry of r.entries) tally.set(entry.exit, (tally.get(entry.exit) ?? 0) + 1);
    lines.push("", `Entry exit codes: ${[...tally].map(([code, n]) => `${code} x${String(n)}`).join(", ")}`);
  }
  lines.push(`Exit: ${r.exit}`);
  return `${lines.join("\n")}\n`;
}

export function pinsVersionText(name: string): string {
  return `${name} ${PINS_TOOL.version} (pinned-set check over the WWIP 0.1 offline verifier)\n${PINS_DESIGNATION}\n`;
}

export function pinsHelpText(name: string): string {
  return [
    `${name}: checks evidence packages against a pin list, one WWIP 0.1 \`check\` of the offline verifier per entry.`,
    PINS_DESIGNATION,
    "",
    "Usage:",
    `  ${name} check --pins <file> --base <dir> [--json]`,
    `  ${name} --help | --version`,
    "",
    "A pin list is a text file you keep outside the material being checked. Each line is a manifest identity (128",
    "lower-case hexadecimal characters), two spaces, and the manifest's path below --base (a WWIP RelPath), ending in",
    "LF. The manifest's directory is the package root. Every entry is checked by the offline verifier:",
    "  evidence-verify check --manifest <path> --root <its directory> --expect-manifest <identity>",
    "This tool computes and compares no digest itself, reads no package file and writes no file.",
    "",
    "There is no single verified value. Each entry carries the verifier's own result, with what that run establishes",
    "and what it does not. A match establishes integrity relative to the pin list as you supplied it: never who wrote",
    "the pin list or the packages (authenticity), provenance, freshness or factual validity. Take the identities from",
    "a record you trust, never from the package being checked; a pin list inside --base is refused, and a copy of a",
    "package's own identity file placed elsewhere cannot be told apart from an independent record. Nothing below",
    "--base that the pin list does not name is examined. The check is not race-free.",
    "",
    "Exit code: the first of 70, 64, 130, 73, 66, 2, 1, 3, 0 found among the entries' exit codes (the profile's EX-2",
    "order), so a missing, refused, differing or unresolved package is never reported as success. A pin list or base",
    "directory that cannot be used stops the run before any entry: 66 when it is missing or unreadable, otherwise 2.",
    "Documentation: conformance/wwip-interop/INTEGRATION.md.",
    "",
  ].join("\n");
}
