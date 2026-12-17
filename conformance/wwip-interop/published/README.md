# Published evidence packages checked against WWIP 0.1

**Status: experimental, pre-release and unaudited**, like the WalletWall Integrity Profile (WWIP) 0.1 itself
([`spec/INTEGRITY_PROFILE.md`](../../../spec/INTEGRITY_PROFILE.md)). This folder is informative: it adds no rule to the
profile, and nothing here is a WWIP requirement.

[`../example-package/`](../example-package) is synthetic and was written by this repository. This folder holds the
other half of the evidence: packages that another repository published, written by producers this repository does not
contain, checked here with this repository's verifier and with standard tools.

## Source

| | |
| --- | --- |
| Repository | `https://github.com/Wallet-Wall/walletwall-quantum-lab` (public, MIT License, Copyright (c) 2026 WalletWall) |
| Revision | `770949c6e25c2aa0c8846a65579100ae02838d64` (its `main` when read on 2026-12-07 UTC) |
| Layout | `evidence/<name>/` with `MANIFEST.wwip.json`, `SHA512SUMS` and `MANIFEST.wwip.identity.txt`, as [`../README.md`](../README.md) describes |

The revision is a git object id. It says where the bytes were read; it is not a WWIP commitment and nothing here relies
on it for integrity.

## What is here

- `quantum-lab.pins`: a pin list ([`../INTEGRATION.md`](../INTEGRATION.md)) with one line for each evidence package
  that revision publishes: the manifest identity, two spaces, and the manifest's path below a checkout of that revision.
- `quantum-lab/evidence/ql-foundation-01-r1/`: an unmodified, byte-exact copy of the smallest of those packages (eight
  files, 38,996 bytes). The others are not copied; together they are about 1.9 MB and are one `git fetch` away.
  `.gitattributes` marks this folder `-text`, so no checkout converts a line ending in it.
- `quantum-lab/LICENSE`: the source repository's license file at that revision, kept with the copy.

| Package | Declared files | Declared bytes | Manifest identity (first 16 of 128 characters) | Copied here |
| --- | --- | --- | --- | --- |
| `authorization-01` | 8 | 28,715 | `0a1b38b5e78c429a` | no |
| `crypto-resilience-01` | 13 | 444,656 | `1d396dc6221a8730` | no |
| `crypto-validation-01` | 14 | 851,020 | `b1e065d99764c60d` | no |
| `key-admission-01-conformance` | 10 | 56,573 | `9416f98da31fb6d8` | no |
| `ql-foundation-01` | 11 | 146,962 | `1b4769e7b06b18b5` | no |
| `ql-foundation-01-r1` | 5 | 36,777 | `55d52fe2d582443f` | yes |
| `security-margins-01` | 7 | 223,176 | `3205c80f002da46f` | no |
| `verifier-economics-01` | 15 | 119,322 | `c2e25fe21e0a62e9` | no |

Every package declares itself as `selfPath` and its two sidecars as `sidecarPaths`, so each directory holds three files
more than its manifest's `files` array. Abbreviated identities are for reading only; every tool takes the full value
from `quantum-lab.pins`.

## Where the pinned identities come from, and what they are worth

Each identity in `quantum-lab.pins` was read from the source repository's research records at that revision (files
under `research/`, outside every package), and was required to equal three other values: the package's own
`MANIFEST.wwip.identity.txt`, the identity this repository's verifier computes from the manifest, and the SHA-512 of
the tag, one zero byte and the manifest's stored text computed with `sha512sum`.

All of those come from one repository at one revision. The pin list therefore records what this repository read; it is
not a statement by the Quantum Lab, it authenticates nothing, and it says nothing about whether that revision is
current. Its use is narrower and real: a later acquisition, or the copy in this folder, either still holds exactly those
bytes or the check says which package differs. A change to the pin list is a reviewed change to this repository.

## What was checked

At the revision above, on Windows and on Linux, with Node.js 24:

- all eight packages give outcome SUCCESS with assurance case `CM_COMPLETE_EXPECTED` against their pinned identities:
  the manifest admitted, its identity equal to the pin, every declared file at its path with its size and SHA-512, and
  no undeclared entry beside them;
- for all eight, `sha512sum -c SHA512SUMS` passes and the identity recomputed with `printf`, `tr` and `sha512sum`
  equals the pin (the two commands of [`../README.md`](../README.md));
- every manifest is stored as exactly the canonical text this repository's canonicalizer produces for it, so two
  independent producers and this implementation agree on the canonical form of real manifests;
- for the copied package, on every pull request and on both platforms
  (`packages/evidence-integrity/test/interop-published.test.ts`): the checks above, the independent Python confirmer's
  admission and identity, a receipt that passes consumer validation, a result and a receipt that are the same bytes on
  both platforms, and negative controls (a changed, shortened, missing or undeclared file, an edited manifest, another
  manifest version, and a package rewritten to agree with itself).

None of this establishes who produced the packages, how they were produced, that they are current, or that what they
say is true.

## Checking all eight yourself

Acquisition uses the network and is a separate step, done with your own tools. Verification is offline.

```text
git init quantum-lab
git -C quantum-lab -c core.autocrlf=false fetch --depth 1 https://github.com/Wallet-Wall/walletwall-quantum-lab 770949c6e25c2aa0c8846a65579100ae02838d64
git -C quantum-lab -c core.autocrlf=false checkout --detach FETCH_HEAD

node scripts/evidence-pins.ts check --pins conformance/wwip-interop/published/quantum-lab.pins --base quantum-lab
```

Exit 0 means every pinned package gave SUCCESS against its pin. The same check as a test, with each entry compared to
the verifier's own output and to the fingerprints recomputed from the stored bytes:

```text
WWIP_QUANTUM_LAB_CHECKOUT=quantum-lab node --test --test-reporter=tap packages/evidence-integrity/test/manual/published-packages.test.ts
```

Run against the copy in this folder, the same pin list gives exit 66: one entry is SUCCESS and seven are NO_INPUT. A
pinned package that is absent is never reported as success.

## Updating

When the source repository publishes another package or revision, the revision above, the pin list, the table and the
pins in `interop-published.test.ts` change together in one reviewed change, with the identities read again from the
source repository's records. Nothing here is regenerated automatically, and nothing is fetched by a test.
