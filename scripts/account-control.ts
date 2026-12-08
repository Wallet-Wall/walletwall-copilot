/**
 * account-control: reads who controls an account from chain readings the caller supplies, and says for how many of
 * the required signers a signature by their key is already on chain. Experimental, pre-release and unaudited.
 *
 * It opens no network connection and holds no key or credential. `plan` prints a JSON-RPC 2.0 batch of read-only
 * requests; the caller sends it to a node of their own choosing with their own tool and saves the answer; `assess`
 * reads the saved answers. It reads the files named on its command line and writes to standard output only.
 * The rules are packages/account-control/src/core; this file is the file reading and the exit code.
 */

import { readFileSync, statSync } from "node:fs";
import { USAGE, parseCommandLine, runAssess, runPlan, type Run } from "../packages/account-control/src/core/assess.ts";
import { EXIT, LIMITS, TOOL } from "../packages/account-control/src/core/vocabulary.ts";

const NAME = "account-control";

/** A file's bytes, or the reason it gave none. A file over the limit is not read at all. */
function load(path: string): Uint8Array | "MISSING" | "TOO_LARGE" {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return "MISSING";
    if (stat.size > LIMITS.responseBytes) return "TOO_LARGE";
    return readFileSync(path);
  } catch {
    return "MISSING";
  }
}

function main(argv: readonly string[]): Run {
  const inv = parseCommandLine(argv);
  if (inv.kind === "help") return { exit: EXIT.OK, stdout: `${USAGE}\n`, stderr: "" };
  if (inv.kind === "version") return { exit: EXIT.OK, stdout: `${TOOL.name} ${TOOL.version}\n`, stderr: "" };
  if (inv.kind === "usage") return { exit: EXIT.USAGE, stdout: "", stderr: `${NAME}: ${inv.message}\n${USAGE}\n` };

  const files: Uint8Array[] = [];
  const named = inv.kind === "plan" ? [["account", inv.accountResponses] as const] : [["account", inv.accountResponses] as const, ["signers", inv.signerResponses] as const];
  for (const [stage, path] of named) {
    if (path === null) continue;
    const bytes = load(path);
    if (bytes === "MISSING") return { exit: EXIT.NO_INPUT, stdout: "", stderr: `${NAME}: cannot read a file named on the command line\n` };
    if (bytes === "TOO_LARGE") return { exit: EXIT.REFUSED, stdout: "", stderr: `REFUSED RESPONSES_TOO_LARGE (${stage} stage)\n` };
    files.push(bytes);
  }
  if (inv.kind === "plan") return runPlan(inv.subject, files[0] ?? null);
  return runAssess(inv.subject, files[0]!, files[1]!, inv.expectSingleton, inv.json);
}

let run: Run;
try {
  run = main(process.argv.slice(2));
} catch {
  run = { exit: EXIT.INTERNAL, stdout: "", stderr: `${NAME}: internal error\n` };
}
// A reader that has gone away is an output failure, reported by the exit code and never by a stack trace.
process.stdout.on("error", () => {
  process.exitCode = EXIT.OUTPUT_FAILED;
});
process.stderr.write(run.stderr);
process.stdout.write(run.stdout, (error) => {
  process.exitCode = error ? EXIT.OUTPUT_FAILED : run.exit;
});
