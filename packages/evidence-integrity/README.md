# WWIP 0.1 integrity core and offline verifier

**Status: experimental, pre-release and unaudited.** This directory is an open-source incubation of the WalletWall
Integrity Profile (WWIP) 0.1, specified in [`spec/INTEGRITY_PROFILE.md`](../../spec/INTEGRITY_PROFILE.md). It is not a
stable or supported release, it is not published as a package (there is no `package.json` here on purpose), nothing in
production depends on it, and it is not part of the shipped MCP bundle or plugin. No independent professional
cryptographic review has taken place; one is required before any production adoption, stable supported distribution or
production signing. It defines no signing, keys or attestations and makes no post-quantum assurance claim.

## What it does

The offline command-line verifier, `scripts/evidence-verify.ts`, runs with the Node.js version this repository requires
and opens no network connection:

```text
node scripts/evidence-verify.ts fingerprint <file> [--expect-sha512 <hex> | --expect-sums <file>] [--json] [--receipt <path> [--receipt-time]]
node scripts/evidence-verify.ts check --manifest <file> --root <dir> [--expect-manifest <hex> | --expect-sums <file>] [--json]
                                [--receipt <path> [--receipt-files] [--receipt-time]]
node scripts/evidence-verify.ts vectors [--json]
node scripts/evidence-verify.ts --help | --version
```

- `fingerprint` computes the SHA-512 of a file's bytes (an L0 fingerprint) and, when given an expected value, compares
  them.
- `check` admits a WWIP 0.1 manifest, computes its identity, and checks a declared scope against it: every declared file
  at exactly its path with its size and digests, and nothing undeclared.
- `vectors` runs the pinned conformance vectors in `conformance/wwip-vectors-0.1.json` against this implementation.

Every result states what the run establishes and what it does not, and authenticity is never established. A digest
match establishes integrity relative to the expected value only. Without `--expect-manifest` (or `--expect-sums`), a
`check` compares the scope with the manifest it was given, and anyone able to change the files could also have changed
that manifest: supply the expected manifest identity from an independent channel. Exit codes: 0 success, 1 negative,
3 indeterminate, 2 refused, 66 no input, 64 usage, 70 internal error, 73 output failed, 130 interrupted.

Limits worth knowing (all in the profile): verification is not race-free, and a change made while it runs may go
undetected; only a file's default data stream is read; links, junctions and device boundaries are never crossed; a
required file-system identity that the platform does not report refuses the run; a scope on a network file system, or
cloud-file placeholders, can make the operating system fetch content over the network while files are read; receipts
are unsigned reports, written only on request and outside the scope. After a failed receipt write the file the verifier
created is truncated to zero bytes through its own descriptor (never deleted or reopened by path); a residual file at a
receipt path (empty, partial after an abrupt termination, or never acknowledged) is not a receipt and may be deleted by
hand. macOS is untested.

## Layout

| Layer | Where | May import |
| --- | --- | --- |
| L2 pure core | `src/core/` | itself, and the shared strict JSON reader |
| L3 identity binding | `src/node/identity.ts` | L2, the shared `canonicalize` and `domainSeparatedBytes`, `createHash` |
| L4 file-system adapter (internal) | `src/node/fs-adapter.ts` | L2, `node:fs`, `node:path`, `createHash` |
| L5 command line | `scripts/evidence-verify.ts` | L2, L3, and L4's production construction only |
| L6 tests and conformance | `test/`, `conformance/wwip-vectors-0.1.json`, `conformance/wwip-python/` | anything except network modules |

The core is a set of pure functions and generator-based run procedures: they yield every file-system and identity
request as data and take no function from their callers, so the whole stage order, interruption handling and result
assembly is testable without a file system. The shared primitives (`canonical.ts`, `preimage.ts`, `strict-json.ts`) are
reused unchanged; this package contains no canonicalizer, no preimage construction and no cryptographic code of its own.

## Tests

`npm run verify:wwip` runs the suites in `test/` (unit, integration, fault-injection and command-line tests, the vector
pin, and the independent Python confirmer, which needs a `python3` or `python` on the path). Some scenarios run on one
platform only (POSIX permissions, FIFOs and byte names on Linux; junctions, short names, streams and unpaired-surrogate
names on Windows).

[`conformance/wwip-interop/`](../../conformance/wwip-interop/README.md) holds a small synthetic evidence package in the
layout other WalletWall repositories publish, with the offline checks that apply to it, from this verifier and from
standard tools; `test/interop-fixture.test.ts` pins them.

`scripts/evidence-pins.ts` is tooling above the verifier and not part of WWIP 0.1, whose command set is unchanged. It
checks several packages against a pin list (a text file of expected manifest identities that its holder keeps outside
the material being checked) by running `evidence-verify check --expect-manifest` once per entry, and it computes and
compares no digest itself. Its pure rules are `src/core/pins.ts`, which no module of the verifier imports;
`test/pins.test.ts` pins them. [`conformance/wwip-interop/INTEGRATION.md`](../../conformance/wwip-interop/INTEGRATION.md)
describes it together with the exit codes and result members a pipeline can rely on, and
[`conformance/wwip-interop/published/`](../../conformance/wwip-interop/published/README.md) holds a pin list for
evidence packages another repository published, with a byte-exact copy of one of them
(`test/interop-published.test.ts`; all of them by hand with `test/manual/published-packages.test.ts`).

[`spec/COMMITMENT_DOMAINS.md`](../../spec/COMMITMENT_DOMAINS.md) is a draft of the commitment-domain registry for the
next WWIP version: who owns which tag namespace, and which leading byte patterns are reserved for one owner's untagged
formats. It is not in force and is not part of WWIP 0.1. `src/core/domains.ts` implements it as pure functions that
no module of the verifier imports; [`conformance/wwip-domains/`](../../conformance/wwip-domains/README.md) holds the
registry file, cross-language vectors and a second implementation in Python, and `test/domains.test.ts` pins them.

Large inputs and Node 22 are checked by hand, never on every pull request:

```text
node --test --test-reporter=tap packages/evidence-integrity/test/manual/large.test.ts      (Linux; reads 4 GiB, creates 100,001 entries)
node --test --test-reporter=tap packages/evidence-integrity/test/manual/node-versions.test.ts  (set WWIP_NODE_BINARIES to two node paths)
```

The vector file is generated from hand-written cases by `test/support/gen-vectors.ts`; regenerating it changes the pin in
`src/core/constants.ts` in the same change, and the Python confirmer must agree before the change is reviewed.
