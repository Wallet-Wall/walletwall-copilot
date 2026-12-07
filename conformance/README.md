# Conformance corpus (WWEP 0.1 draft)

Each JSON file is one case: `{ id, category, claimCategory, description, evaluatedAt, bundle, expect }`.

| Directory | Cases | Focus |
| --- | --- | --- |
| `evidence/` | `EVD-*` | identity, spoofed symbols, duplicate/missing evidence, NO_RESULT vs ZERO, UNKNOWN vs FALSE, malformed numbers, decimal precision, quantity vs USD |
| `authority/` | `AUT-*` | claim-specific authority, transport vs authority, provider independence, authority escalation, derived limitations |
| `freshness/` | `FRS-*` | staleness, pinned vs current, future timestamps, finality |
| `conflict/` | `CNF-*` | observation and assertion conflicts, case-insensitive address identity, declared conflicts, reused assertion, source, observation and derivation ids, supersession integrity, supersessions that cannot be valid and cannot hide a conflict, supersessions that end the standing of an assertion and not a disagreement it was part of, overlapping supersessions in either record order |
| `adversarial/` | `ADV-*` | schema abuse, bounds, prototype keys, cycles in either record order, dangling references, derivation and recomputation tampering, derived subject forgery |
| `privacy/` | `PRIV-matrix.json` | requirement-to-test matrix; the privacy tests themselves live in `packages/mcp/test/privacy` |

The case files are **generated** from `packages/mcp/test/support/cases.ts` (`node scripts/gen-conformance.ts`; CI runs `--check`). Expectations in that file are written by hand, not computed by the engine. The runner is `packages/mcp/test/support/runner.ts`; `npm run conformance:report` prints results **by claim category**. No single accuracy score exists and none should be derived.

A case passes only if every stated expectation holds. Expectations name support, freshness and finality states, corroboration counts, required or forbidden limitation codes, conflicts, supersession, required invariant violations (or none), and the readiness classification over the same bundle.

`CNF-016` is a characterization of current contract behaviour, not a statement that the behaviour is safe: two finalized readings at one height with different block hashes are two fork-specific claims. Whether WWEP models state at canonical height N or state in exact block H needs a separate authority and finality decision.

Mutation tests (`packages/mcp/test/sandbox/mutation.test.ts`) alter chain ID, contract address, decimals, amount, freshness, finality, authority and the dependency graph of a known-good bundle and require rejection, a violation, or a downgrade.

`npm run test:evidence-identity-mutation` mutates the engine's source instead: each broken implementation of subject identity, reused record ids, record order, the future check or the adapter's timeout sweep must fail a named test. It rewrites files while it runs, so it is a developer and review tool, not part of `npm test`.

## WWIP 0.1 vectors (experimental)

`wwip-vectors-0.1.json` holds the conformance vectors of the WalletWall Integrity Profile 0.1 (`spec/INTEGRITY_PROFILE.md`;
experimental, pre-release and unaudited). Inputs are lowercase hexadecimal of exact bytes; refusal expectations are
written by hand in `packages/evidence-integrity/test/support/vector-cases.ts`, and the file is generated from them by
`packages/evidence-integrity/test/support/gen-vectors.ts`. Its SHA-512 is pinned in the verifier
(`packages/evidence-integrity/src/core/constants.ts`), which refuses any other file before parsing it.
`wwip-python/confirm.py` is an independent confirmer written from the specification alone (Python standard library only);
`npm run verify:wwip` runs it, and `node scripts/evidence-verify.ts vectors` runs the vectors against the reference.

## Commitment-domain registry draft (experimental)

`wwip-domains/` holds the machine-readable form, the cross-language vectors and a Python second implementation of the
commitment-domain registry draft (`spec/COMMITMENT_DOMAINS.md`; draft, experimental, pre-release and unaudited). The
draft is not in force and the WWIP 0.1 verifier reads none of it. See `wwip-domains/README.md`.
