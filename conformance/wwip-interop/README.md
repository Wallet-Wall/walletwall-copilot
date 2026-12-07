# WWIP 0.1 cross-repository compatibility fixture

**Status: experimental, pre-release and unaudited**, like the WalletWall Integrity Profile (WWIP) 0.1 itself
([`spec/INTEGRITY_PROFILE.md`](../../spec/INTEGRITY_PROFILE.md)). This folder is informative: it adds no rule to the
profile, and nothing here is a WWIP requirement.

`example-package/` is a small synthetic evidence package in the layout WalletWall repositories use to publish evidence
(for example the packages under `evidence/` in `Wallet-Wall/walletwall-quantum-lab`). It holds no measurement, evidence
or claim. `packages/evidence-integrity/test/interop-fixture.test.ts` runs the offline verifier on it and on tampered
copies of it, and checks that the tool-independent checks below agree with the verifier.

## Layout

| File | Role |
| --- | --- |
| `data/readings.json`, `method.txt` | the package's files, declared in the manifest |
| `MANIFEST.wwip.json` | a WWIP Manifest 0.1 (`subject.kind` `EVIDENCE_PACKAGE`), stored as its JCS-WW text followed by one LF; it declares itself as `selfPath` and the two files below as `sidecarPaths` |
| `SHA512SUMS` | the declared files' SHA-512 fingerprints in GNU `sha512sum` form, one line per manifest entry, in the manifest's order |
| `MANIFEST.wwip.identity.txt` | one line: the manifest identity, two spaces, `MANIFEST.wwip.json`, LF. The identity is an L1 digest, not a file fingerprint, so `sha512sum -c` does not apply to it |

WWIP 0.1 fixes none of these file names: they are a convention this fixture shares with the repositories that publish
the layout. Storing the manifest as its canonical text is a convention too; the profile defines the identity over the
parsed manifest, however the file is formatted (section 9.1).

Manifest identity of `example-package/`:

```text
0bb9c36e27d319f46b8d4ba7b3b65c3fef3fb3d5115de2139e9234d81cf8b36db33f1ac3c500002f4307258c7a1f52a86da617eecd8803d20fab0cd759075e6c
```

## Verifying offline

From a checkout of this repository you trust, at its root:

```text
node scripts/evidence-verify.ts check --manifest conformance/wwip-interop/example-package/MANIFEST.wwip.json --root conformance/wwip-interop/example-package --expect-manifest <identity>
```

This compares the manifest's identity with the value you supply and checks every declared file at exactly its path,
size and SHA-512 digest, with no undeclared file beside them (exit 0). Take the identity from a record you trust, not
from the package: `--expect-sums MANIFEST.wwip.identity.txt` is admitted, but it only compares the package with itself.

Standard tools give two separate checks without any WalletWall software (GNU coreutils shown; `shasum -a 512` gives the
same digests):

```text
cd conformance/wwip-interop/example-package
sha512sum -c SHA512SUMS
{ printf 'walletwall.integrity/0.1/manifest\000'; tr -d '\n' < MANIFEST.wwip.json; } | sha512sum
```

The first command checks each file named in `SHA512SUMS` against the digest that list gives (L0 fingerprints, section
7). It does not authenticate the list or establish completeness. Editing `SHA512SUMS` may make it fail, but failure is
not guaranteed: a list with one line removed still passes. The second command recomputes the manifest identity as
section 8 defines it: the tag, one zero byte, the canonical text. That shortcut is valid only because the manifest is
stored as its canonical text plus LF, and canonical JSON never contains a raw LF.

The verifier checks the declared files' paths, sizes and SHA-512 digests, and the scope's completeness: every declared
file present, nothing undeclared. It does not verify the content of `SHA512SUMS` or its agreement with the manifest:
sidecar content is outside the manifest's coverage (section 10, D-5), so an edited `SHA512SUMS` does not change the
verifier's result. Comparing the sums list with the manifest's entries is a separate check, which
`packages/evidence-integrity/test/interop-fixture.test.ts` makes for this package (T-XR-03). None of these checks
establishes who produced the package.

## One-line sums files and this repository's release records

`--expect-sums` admits a file of exactly one line, `<128 hex>  <name>` or `<128 hex> *<name>`, whose name ends in the
target's file name (section 13, EP-4 and EP-5). The `.sha512` sidecars that `Wallet-Wall/walletwall-openai` writes
beside its archives have this form, and so does `security/bundle.sha512` for the bundle it names. Two kinds of release
record in `security/` do not:

- `security/mcpb.sha512` and `security/plugin-artifact.sha512` describe the artifact in their name field, so they are
  not sums files for either tool. Pass their first 128 characters with `--expect-sha512` when fingerprinting the
  artifact they describe.
- `security/tool-manifest.sha512` and `security/plugin-manifest.sha512` hold, under release-integrity policy v1, the
  SHA-512 of the RFC 8785 form of a JSON file without a domain tag. They are neither L0 fingerprints of the committed
  files nor WWIP identities, and WWIP does not reinterpret them (invariant I-4).

## Published packages, pin lists and pipelines

[`published/`](published/README.md) holds the counterpart of the synthetic example: a pin list for the evidence
packages `Wallet-Wall/walletwall-quantum-lab` published at a recorded revision, a byte-exact copy of the smallest of
them, and what was checked. `packages/evidence-integrity/test/interop-published.test.ts` pins it.

[`INTEGRATION.md`](INTEGRATION.md) describes how another repository or a build pipeline uses the verifier: the exit
codes and result members to rely on, what a pass does and does not establish, and `scripts/evidence-pins.ts`, which
checks several packages against a pin list by running the verifier once per entry.

## Using the fixture from another repository

The files and the identity above are fixed. An implementation in another language can check its L0 fingerprints and
its manifest identity against them, and its static layers against the pinned vector file
`conformance/wwip-vectors-0.1.json` (its SHA-512 is `VECTOR_FILE_SHA512` in
`packages/evidence-integrity/src/core/constants.ts`). Pin whatever you copy by its SHA-512. Commitment tags a
repository defines for its own objects remain that repository's own; WWIP 0.1 registers only the tags listed in
section 8, and this fixture registers none.
