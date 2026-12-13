import { z } from "zod";
import { RECORD_STATUSES } from "./registry.ts";
import {
  ADDRESS_RE,
  AssertionSchema,
  CHAIN_ID_RE,
  ClaimTypeSchema,
  DerivationSchema,
  EvaluatedAtSchema,
  FinalitySchema,
  FreshnessSchema,
  HASH_RE,
  ISO_RE,
  LIMITATION_CODES,
  ObservationSchema,
  OriginSchema,
  SupportStateSchema,
  TEMPORALITIES,
} from "./schemas.ts";

/**
 * Output contracts: the exact shape of each tool's `structuredContent`, closed at every level. They describe results
 * and compute nothing. The server declares them as `outputSchema` and checks every result against them before it is
 * returned, so every distribution (the stdio server and any remote adapter) serves the same contract from this file.
 */

const text = z.string();
const nullableText = text.nullable();
const texts = z.array(text);
const digest = text.regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const object = z.strictObject;
const limitations = z.array(z.enum(LIMITATION_CODES));
const date = text.regex(/^\d{4}-\d{2}-\d{2}$/);
const chainId = text.regex(CHAIN_ID_RE);
const address = text.regex(ADDRESS_RE);

const registryAsset = object({
  symbol: text,
  name: text,
  chainId,
  address,
  decimals: text,
  issuerName: text,
  authorityId: text,
  verification: object({
    status: z.enum(RECORD_STATUSES),
    verifiedAt: date,
    identity: object({
      class: z.literal("AUTHORITY_ATTESTED"),
      authorityId: text,
      publisher: text,
      url: text,
      locator: text,
      publishedAddress: address,
      retrievedAt: date,
    }).nullable(),
    decimals: object({
      class: z.literal("CHAIN_OBSERVED"),
      chainId,
      blockNumber: text,
      blockHash: text.regex(HASH_RE),
      blockTimestamp: text.regex(ISO_RE),
      finality: z.literal("FINALIZED"),
      method: z.literal("eth_call decimals()"),
      observedValue: text,
    }).nullable(),
  }),
});

const diagnostic = object({
  limitation: z.enum(["INVALID_SUBJECT", "SUBJECT_MISMATCH", "INVALID_VALUE", "VALUE_MISMATCH"]),
  record: z.enum(["ASSERTION_SUBJECT", "ASSERTION_VALUE", "OBSERVATION_SUBJECT", "OBSERVATION_PAYLOAD"]),
  observationId: nullableText,
  requiredKeys: texts,
  missingKeys: texts,
  unexpectedKeys: texts,
  mismatchedKeys: texts,
  invalidKeys: z.array(object({ key: text, reason: z.enum(["WRONG_TYPE", "INVALID_FORMAT"]) })),
});

const evaluatedAssertion = object({
  assertionId: text,
  claimType: ClaimTypeSchema,
  origin: OriginSchema,
  temporality: z.enum(TEMPORALITIES),
  supportState: SupportStateSchema,
  freshnessState: FreshnessSchema,
  finalityState: FinalitySchema.nullable(),
  authority: object({ authorityId: text, kind: text, scope: ClaimTypeSchema, satisfied: z.boolean() }).nullable(),
  limitations,
  diagnostics: z.array(diagnostic),
  independentCorroboration: count.nullable(),
  conflictsWith: texts,
  supersededBy: nullableText,
  dependencies: object({ observationIds: texts, assertionIds: texts }),
  policyId: nullableText,
  digest,
});

/**
 * The assertion readiness suggests. Its limitations are the union, without repeats, of both inputs' limitations, so
 * they can number more than the 32 an input assertion may list, never more than there are codes.
 */
const suggestedAssertion = AssertionSchema.extend({ limitations: z.array(z.enum(LIMITATION_CODES)).max(LIMITATION_CODES.length) });

const map = <T extends z.ZodType>(value: T) => z.record(text, value);
const provAttributes = map(z.union([text, z.boolean(), z.null()]));
const provDerivation = object({ "prov:generatedEntity": text, "prov:usedEntity": text });

const OUTPUTS: ReadonlyMap<string, z.ZodType> = new Map<string, z.ZodType>([
  [
    "resolve_asset",
    object({
      resolution: z.enum(["REGISTRY_MATCH", "NOT_IN_REGISTRY", "SYMBOL_CANDIDATES", "NO_SYMBOL_MATCH", "CHAIN_NOT_IN_REGISTRY"]),
      supportState: SupportStateSchema,
      origin: z.literal("WALLETWALL_DERIVED"),
      registry: object({ version: text, status: text }),
      asset: registryAsset.nullable(),
      candidates: z.array(registryAsset),
      limitations,
      notes: texts,
    }),
  ],
  [
    "normalize_observation",
    object({ observation: ObservationSchema, canonicalJson: text, evidenceDigest: digest, contentDigest: digest, balanceDecimal: nullableText }),
  ],
  [
    "inspect_evidence",
    object({
      wwepVersion: text,
      evaluatedAt: EvaluatedAtSchema,
      bundleDigest: digest,
      versions: object({ wwep: text, registry: text, policies: text, rules: text }),
      assertions: z.array(evaluatedAssertion),
      invariantViolationCount: count,
    }),
  ],
  [
    "check_invariants",
    object({
      pass: z.boolean(),
      violationCount: count,
      bundleDigest: digest,
      violations: z.array(object({ invariant: text.regex(/^INV-(?:0[0-9]|1[0-3])$/), code: text, assertionId: nullableText, rule: text })),
    }),
  ],
  [
    "trace_provenance",
    object({
      target: text,
      lineage: z.array(object({ id: text, kind: z.enum(["assertion", "observation"]), depth: count })),
      prov: object({
        prefix: map(text),
        entity: map(provAttributes),
        activity: map(provAttributes),
        agent: map(provAttributes),
        wasDerivedFrom: map(provDerivation),
        wasRevisionOf: map(provDerivation),
        wasAttributedTo: map(object({ "prov:entity": text, "prov:agent": text })),
        wasGeneratedBy: map(object({ "prov:entity": text, "prov:activity": text })),
        used: map(object({ "prov:activity": text, "prov:entity": text })),
      }),
      issues: z.array(object({ code: z.enum(["TARGET_NOT_FOUND", "DANGLING_REFERENCE", "DEPENDENCY_CYCLE"]), id: nullableText })),
    }),
  ],
  [
    "assess_vault_readiness",
    object({
      claimType: z.literal("VAULT_TECHNICAL_READINESS"),
      classification: z.enum(["CRITERIA_MET", "CRITERIA_NOT_MET", "NOT_ESTABLISHED"]),
      ruleId: text,
      rulesVersion: text,
      criteria: z.array(object({ id: text, description: text, outcome: z.enum(["MET", "NOT_MET", "INDETERMINATE"]), reason: text })),
      inputs: z.array(object({ assertionId: text, claimType: ClaimTypeSchema, supportState: SupportStateSchema, digest })),
      supportOfInputs: SupportStateSchema,
      limitations,
      doesNotEstablish: texts,
      suggestedDerivation: DerivationSchema,
      suggestedAssertion,
      resultDigest: digest,
    }),
  ],
]);

/**
 * `{"type": [a, b]}` rewritten as `{"anyOf": [{"type": a}, {"type": b}]}`: the same values are valid, and validators in
 * strict mode (Ajv's `strictTypes`) accept it. A union with sibling keywords would need them placed per branch, so it
 * is refused here rather than rewritten.
 */
function withoutTypeUnions(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(withoutTypeUnions);
  if (node === null || typeof node !== "object") return node;
  const rewritten: Record<string, unknown> = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, withoutTypeUnions(value)]));
  if (!Array.isArray(rewritten.type)) return rewritten;
  const { type, ...siblings } = rewritten;
  if (Object.keys(siblings).length > 0) throw new Error("A type union with sibling keywords cannot be rewritten.");
  return { anyOf: (type as unknown[]).map((member) => ({ type: member })) };
}

/**
 * The JSON Schema a tool declares as its `outputSchema`, in MCP's default dialect (2020-12). It carries no `$schema`:
 * a client whose validator checks schemas against its own meta-schema (Ajv's default) cannot compile one that names the
 * 2020-12 meta-schema, while every keyword used here means the same in draft-07. Unions are written with anyOf.
 */
export function outputJsonSchema(name: string): Record<string, unknown> {
  const schema = OUTPUTS.get(name);
  if (schema === undefined) throw new Error("This tool has no output contract.");
  const { $schema: _dialect, ...contract } = z.toJSONSchema(schema, { target: "draft-2020-12", reused: "inline" });
  return withoutTypeUnions(contract) as Record<string, unknown>;
}

/** True only when `result` matches the named tool's output contract exactly. An unknown tool has no valid result. */
export function checkToolOutput(name: string, result: unknown): boolean {
  return OUTPUTS.get(name)?.safeParse(result).success === true;
}
