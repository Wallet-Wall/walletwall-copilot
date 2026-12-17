/**
 * The closed command line of the offline verifier (section 16.1), checks 1 to 7. Checks 8 to 10 need the file system
 * and run later (OUTPUT_PREFLIGHT, ACQUISITION). Each check examines the whole command line before the next one runs,
 * and the first failure is the usage error. Options are recognized by their exact spelling only; an option that takes
 * a value takes the next argument, whatever it is. Pure.
 */

import { hasLoneSurrogate } from "./text.ts";

export type UsageCode =
  | "UNKNOWN_COMMAND" | "UNKNOWN_OPTION" | "MISSING_ARGUMENT" | "REPEATED_OPTION" | "UNEXPECTED_ARGUMENT"
  | "CONFLICTING_OPTIONS" | "ARGUMENT_NOT_REPRESENTABLE" | "OUTPUT_EXISTS" | "OUTPUT_PARENT_INVALID" | "OUTPUT_INSIDE_SCOPE";

export type Expectation = { source: "NONE" } | { source: "ARGUMENT"; value: string } | { source: "SUMS_FILE"; path: string };

export type Invocation =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "usage"; code: UsageCode }
  | { kind: "fingerprint"; target: string; expectation: Expectation; json: boolean; receipt: { path: string; time: boolean } | null }
  | { kind: "check"; manifest: string; root: string; expectation: Expectation; json: boolean; receipt: { path: string; files: boolean; time: boolean } | null }
  | { kind: "vectors"; json: boolean };

type Spec = { values: readonly string[]; flags: readonly string[]; operands: number; required: readonly string[] };
const COMMANDS: Readonly<Record<string, Spec>> = {
  fingerprint: { values: ["--expect-sha512", "--expect-sums", "--receipt"], flags: ["--json", "--receipt-time"], operands: 1, required: [] },
  check: { values: ["--manifest", "--root", "--expect-manifest", "--expect-sums", "--receipt"], flags: ["--json", "--receipt-files", "--receipt-time"], operands: 0, required: ["--manifest", "--root"] },
  vectors: { values: [], flags: ["--json"], operands: 0, required: [] },
  "--help": { values: [], flags: [], operands: 0, required: [] },
  "--version": { values: [], flags: [], operands: 0, required: [] },
};
/** U+FFFD, built from its code point so this source stays ASCII. */
const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);
const PATH_OPTIONS = new Set(["--expect-sums", "--receipt", "--manifest", "--root"]);

export function parseCommandLine(argv: readonly string[]): Invocation {
  const command = argv[0];
  const spec = command === undefined ? undefined : COMMANDS[command];
  if (command === undefined || spec === undefined || !Object.hasOwn(COMMANDS, command)) return { kind: "usage", code: "UNKNOWN_COMMAND" };

  const options: { name: string; value: string | null; known: boolean }[] = [];
  const operands: string[] = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.length > 1 && a.startsWith("-")) {
      if (spec.values.includes(a)) {
        const value = i + 1 < argv.length ? argv[i + 1]! : null;
        if (value !== null) i++;
        options.push({ name: a, value, known: true });
      } else options.push({ name: a, value: null, known: spec.flags.includes(a) });
    } else operands.push(a);
  }
  const names = options.map((o) => o.name);
  const present = (n: string): boolean => names.includes(n);

  if (options.some((o) => !o.known)) return { kind: "usage", code: "UNKNOWN_OPTION" };
  if (options.some((o) => spec.values.includes(o.name) && o.value === null) || spec.required.some((r) => !present(r)) || operands.length < spec.operands) {
    return { kind: "usage", code: "MISSING_ARGUMENT" };
  }
  if (new Set(names).size !== names.length) return { kind: "usage", code: "REPEATED_OPTION" };
  if (operands.length > spec.operands) return { kind: "usage", code: "UNEXPECTED_ARGUMENT" };
  const sources = ["--expect-sha512", "--expect-manifest", "--expect-sums"].filter(present).length;
  if (sources > 1 || ((present("--receipt-files") || present("--receipt-time")) && !present("--receipt"))) return { kind: "usage", code: "CONFLICTING_OPTIONS" };
  const value = (n: string): string | null => options.find((o) => o.name === n)?.value ?? null;
  const paths = [...options.filter((o) => PATH_OPTIONS.has(o.name)).map((o) => o.value as string), ...operands];
  if (paths.some((p) => p.includes(REPLACEMENT_CHARACTER) || hasLoneSurrogate(p))) return { kind: "usage", code: "ARGUMENT_NOT_REPRESENTABLE" };

  const json = present("--json");
  const expectation = (hexOption: string): Expectation => {
    const hex = value(hexOption);
    if (hex !== null) return { source: "ARGUMENT", value: hex };
    const sums = value("--expect-sums");
    if (sums !== null) return { source: "SUMS_FILE", path: sums };
    return { source: "NONE" };
  };
  const receiptPath = value("--receipt");
  switch (command) {
    case "--help":
      return { kind: "help" };
    case "--version":
      return { kind: "version" };
    case "vectors":
      return { kind: "vectors", json };
    case "fingerprint":
      return { kind: "fingerprint", target: operands[0]!, expectation: expectation("--expect-sha512"), json, receipt: receiptPath === null ? null : { path: receiptPath, time: present("--receipt-time") } };
    default:
      return {
        kind: "check",
        manifest: value("--manifest")!,
        root: value("--root")!,
        expectation: expectation("--expect-manifest"),
        json,
        receipt: receiptPath === null ? null : { path: receiptPath, files: present("--receipt-files"), time: present("--receipt-time") },
      };
  }
}
