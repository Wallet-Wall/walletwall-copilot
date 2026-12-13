import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { checkToolOutput, outputJsonSchema } from "../../src/output.ts";
import { toolCallResult } from "../../src/server.ts";
import { TOOLS, callTool, type CallOutcome } from "../../src/tools.ts";
import { EVALUATED_AT, USDC, golden } from "../support/builders.ts";

/** Engine-side checks behind the declared output contracts: the engine's own results pass, anything else fails closed. */

function resultOf(name: string, args: unknown): Record<string, unknown> {
  const outcome = callTool(name, args);
  assert.equal(outcome.ok, true, `${name} failed: ${JSON.stringify(outcome)}`);
  return (outcome as { ok: true; result: Record<string, unknown> }).result;
}
const observation = {
  id: "obs-n1", sourceId: "src-chain", origin: "CHAIN_OBSERVED", observedAt: "2026-10-23T12:00:00Z", finality: "FINALIZED",
  result: "VALUE", chainId: "1", token: USDC, holder: "0x1234567890123456789012345678901234567890", blockNumber: "21000000",
  blockHash: `0x${"ab".repeat(32)}`, balanceAtomic: "1500000", decimals: "6",
};
const readinessArgs = () => ({ bundle: golden(), evaluatedAt: EVALUATED_AT, identityAssertionId: "a-identity", balanceAssertionId: "a-balance" });

describe("output contract checks (engine side)", () => {
  test("every tool has an output contract; an unknown tool has none and nothing passes for it", () => {
    for (const tool of TOOLS) assert.equal(outputJsonSchema(tool.name).type, "object", tool.name);
    assert.throws(() => outputJsonSchema("no_such_tool"), /no output contract/);
    assert.equal(checkToolOutput("no_such_tool", {}), false);
  });

  test("the engine's own results pass for every tool", () => {
    const bundle = golden();
    const results: Record<string, Record<string, unknown>> = {
      resolve_asset: resultOf("resolve_asset", { symbol: "USDC" }),
      normalize_observation: resultOf("normalize_observation", observation),
      inspect_evidence: resultOf("inspect_evidence", { bundle, evaluatedAt: EVALUATED_AT }),
      check_invariants: resultOf("check_invariants", { bundle, evaluatedAt: EVALUATED_AT }),
      trace_provenance: resultOf("trace_provenance", { bundle, assertionId: "a-balance" }),
      assess_vault_readiness: resultOf("assess_vault_readiness", readinessArgs()),
    };
    assert.deepEqual(Object.keys(results).sort(), TOOLS.map((t) => t.name).sort());
    for (const [name, result] of Object.entries(results)) assert.equal(checkToolOutput(name, result), true, name);
  });

  test("a result with an extra key, a missing key, a wrong type or a value outside its enumeration is refused", () => {
    const checked = resultOf("check_invariants", { bundle: golden(), evaluatedAt: EVALUATED_AT });
    assert.equal(checkToolOutput("check_invariants", { ...checked, extra: true }), false, "extra key");
    const { violationCount: _dropped, ...missing } = checked;
    assert.equal(checkToolOutput("check_invariants", missing), false, "missing key");
    assert.equal(checkToolOutput("check_invariants", { ...checked, pass: "yes" }), false, "wrong type");
    const ready = resultOf("assess_vault_readiness", readinessArgs());
    assert.equal(checkToolOutput("assess_vault_readiness", { ...ready, classification: "SAFE" }), false, "outside the enumeration");
    assert.equal(checkToolOutput("assess_vault_readiness", checked), false, "another tool's result");
  });
});

describe("readiness suggestion contract", () => {
  test("the suggested assertion stays closed: an extra key or an unknown limitation code inside it is refused", () => {
    const ready = resultOf("assess_vault_readiness", readinessArgs());
    const suggestion = ready.suggestedAssertion as Record<string, unknown>;
    assert.equal(checkToolOutput("assess_vault_readiness", ready), true);
    assert.equal(checkToolOutput("assess_vault_readiness", { ...ready, suggestedAssertion: { ...suggestion, extra: 1 } }), false, "extra key");
    const codes = suggestion.limitations as string[];
    assert.equal(checkToolOutput("assess_vault_readiness", { ...ready, suggestedAssertion: { ...suggestion, limitations: [...codes, "NOT_A_CODE"] } }), false, "unknown code");
  });
});

describe("tool call results (server side)", () => {
  test("a valid result is returned as JSON text and identical structured content", () => {
    const outcome = callTool("resolve_asset", { symbol: "USDC" });
    const reply = toolCallResult("resolve_asset", outcome);
    assert.equal(reply.isError, undefined);
    assert.deepEqual(reply.structuredContent, (outcome as { ok: true; result: unknown }).result);
    assert.equal(reply.content[0]?.text, JSON.stringify(reply.structuredContent));
  });

  test("a result outside the declared contract fails closed as OUTPUT_CONTRACT with no structured content", () => {
    const outcome = callTool("resolve_asset", { symbol: "USDC" }) as { ok: true; result: Record<string, unknown> };
    const tampered: CallOutcome = { ok: true, result: { ...outcome.result, extra: "x" } };
    const reply = toolCallResult("resolve_asset", tampered);
    assert.equal(reply.isError, true);
    assert.equal("structuredContent" in reply, false);
    assert.deepEqual(JSON.parse(reply.content[0]?.text ?? ""), { error: { code: "OUTPUT_CONTRACT", message: "Tool result did not pass validation." } });
  });

  test("an engine error stays the same tool error", () => {
    const reply = toolCallResult("no_such_tool", callTool("no_such_tool", {}));
    assert.equal(reply.isError, true);
    assert.deepEqual(JSON.parse(reply.content[0]?.text ?? ""), { error: { code: "UNKNOWN_TOOL", message: "No such tool." } });
  });
});
