/**
 * evidence-verify: the offline command-line verifier of the WalletWall Integrity Profile (WWIP) 0.1
 * (spec/INTEGRITY_PROFILE.md). Experimental, pre-release and unaudited.
 *
 * L5 of the reference implementation: it parses the command line (pure core), maps interrupt and termination requests
 * to the run (LC-5), performs the effects the pure run procedures yield through the production file-system adapter and
 * the identity binding, writes the result to standard output (OC-1) and sets the exit code (section 16.2). It exports
 * nothing and accepts no adapter, file-system object or function from anyone (DL-4). It opens no network connection.
 *
 *   node scripts/evidence-verify.ts --help
 */

import { parseCommandLine, type Invocation } from "../packages/evidence-integrity/src/core/cli.ts";
import { VECTOR_FILE_SHA512, VERIFIER } from "../packages/evidence-integrity/src/core/constants.ts";
import { helpText, renderResult, renderRun, versionText } from "../packages/evidence-integrity/src/core/human.ts";
import { INTERRUPTED, type Observation } from "../packages/evidence-integrity/src/core/observations.ts";
import { exitCodeFor } from "../packages/evidence-integrity/src/core/outcome.ts";
import { checkRun, fingerprintRun, vectorsRun, type RunGenerator, type RunOutcome } from "../packages/evidence-integrity/src/core/run.ts";
import { createProductionAdapter } from "../packages/evidence-integrity/src/node/fs-adapter.ts";
import { performIdentity, serialize } from "../packages/evidence-integrity/src/node/identity.ts";

const NAME = "evidence-verify";
const adapter = createProductionAdapter();
const controller = new AbortController();
let requests = 0;
let deferred = false;

/**
 * LC-5: the first request interrupts the run, or is deferred once EVALUATION has completed; a second ends the process
 * at once. The receipt step is one synchronous task (RE-4), so no request is ever handled while a receipt is half
 * written, and this handler performs no file-system operation.
 */
function onSignal(): void {
  requests++;
  if (requests >= 2) process.exit(130);
  if (!deferred) controller.abort();
}

function diagnostic(line: string): void {
  process.stderr.write(`${NAME}: ${line}\n`);
}

/** OC-3: a failed standard output is recorded, never thrown (an 'error' event can follow the write callback). */
let stdoutFailed = false;
process.stdout.on("error", () => {
  stdoutFailed = true;
});

function writeStdout(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    process.stdout.write(text, (err) => resolve((err === null || err === undefined) && !stdoutFailed));
  });
}

const yieldToEvents = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Perform every effect the run procedure yields, in order. */
async function drive(run: RunGenerator): Promise<RunOutcome> {
  let step = run.next();
  let performed = 0;
  while (!step.done) {
    const effect = step.value;
    if (effect.stage === "RECEIPT") deferred = true;
    let observation: Observation;
    if (effect.interruptible && controller.signal.aborted) observation = INTERRUPTED;
    else {
      observation = effect.layer === "identity" ? performIdentity(effect) : await adapter.perform(effect, controller.signal);
      // A request that arrived while an interruptible effect ran interrupts the run (LC-5 a).
      if (effect.interruptible && controller.signal.aborted) observation = INTERRUPTED;
    }
    if (++performed % 64 === 0) await yieldToEvents();
    step = run.next(observation);
  }
  deferred = true;
  return step.value;
}

function utcSeconds(d: Date): string {
  return `${d.toISOString().slice(0, 19)}Z`;
}

async function execute(inv: Exclude<Invocation, { kind: "help" | "version" | "usage" }>): Promise<number> {
  const platform = process.platform === "win32" ? "WINDOWS" : "POSIX";
  const checkedAt = utcSeconds(new Date());
  let outcome: RunOutcome;
  if (inv.kind === "fingerprint") {
    outcome = await drive(fingerprintRun({ target: inv.target, expectation: inv.expectation, receipt: inv.receipt, verifier: VERIFIER, platform, checkedAt }));
  } else if (inv.kind === "check") {
    outcome = await drive(checkRun({ manifestPath: inv.manifest, rootPath: inv.root, expectation: inv.expectation, receipt: inv.receipt, verifier: VERIFIER, platform, checkedAt }));
  } else {
    outcome = await drive(vectorsRun({ vectorPath: `${import.meta.dirname}/../conformance/wwip-vectors-0.1.json`, pin: VECTOR_FILE_SHA512, verifier: VERIFIER }));
  }
  if (outcome.kind === "USAGE") {
    diagnostic(`usage error ${outcome.code}; run '${NAME} --help'`);
    return 64;
  }
  const object = outcome.kind === "RESULT" ? outcome.result : outcome.run;
  const text = inv.json ? serialize(object) : outcome.kind === "RESULT" ? renderResult(outcome.result, inv.kind === "fingerprint" ? inv.target : null) : renderRun(outcome.run);
  const receiptFailed = outcome.kind === "RESULT" && outcome.receiptWriteFailed;
  if (outcome.kind === "RESULT" && outcome.receiptWriteFailed) {
    diagnostic(`RECEIPT_WRITE_FAILED outcome=${object.outcome} residual=${outcome.receiptResidual}`);
    if (outcome.receiptResidual === "NOT_INVALIDATED") diagnostic("RECEIPT_CLEANUP_FAILED: the file created at the receipt path could not be truncated; it may hold part of a receipt, is not a receipt and may be deleted by hand");
    if (outcome.receiptResidual === "UNCERTAIN") diagnostic("RECEIPT_CLEANUP_FAILED: closing the receipt file failed after it was written; completion is uncertain, the file was not truncated and is not a receipt");
  }
  const written = await writeStdout(text);
  if (!written) diagnostic(`STDOUT_WRITE_FAILED outcome=${object.outcome}`);
  return exitCodeFor(object.outcome, receiptFailed || !written);
}

async function main(): Promise<void> {
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.on(s, onSignal);
  try {
    const inv = parseCommandLine(process.argv.slice(2));
    if (inv.kind === "usage") {
      diagnostic(`usage error ${inv.code}; run '${NAME} --help'`);
      process.exitCode = 64;
      return;
    }
    if (inv.kind === "help" || inv.kind === "version") {
      const ok = await writeStdout(inv.kind === "help" ? helpText(NAME) : versionText(NAME, VERIFIER.version));
      process.exitCode = ok ? 0 : 73;
      return;
    }
    process.exitCode = await execute(inv);
  } catch {
    diagnostic("INTERNAL_ERROR: the implementation failed; no result is claimed");
    process.exitCode = 70;
  }
}

await main();
