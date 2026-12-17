# Using the WWIP 0.1 offline verifier from another repository or a build pipeline

**Status: experimental, pre-release and unaudited**, like the WalletWall Integrity Profile (WWIP) 0.1 itself
([`spec/INTEGRITY_PROFILE.md`](../../spec/INTEGRITY_PROFILE.md)). This page is informative. It adds no rule to the
profile; where it and the profile differ, the profile is right. The pin list and the `evidence-pins` tool described
here are tooling above the verifier and are not part of WWIP 0.1.

## What you need

- A checkout of `Wallet-Wall/walletwall-copilot` at a commit you chose and recorded. Nothing is published as a package.
- Node.js 22.18 or later. There is no install step: `scripts/evidence-verify.ts` and `scripts/evidence-pins.ts` load
  only files of this repository and Node.js built-in modules.
- No account, network service, API key or subscription. Neither script opens a network connection.

## One package

```text
node scripts/evidence-verify.ts check --manifest PKG/MANIFEST.wwip.json --root PKG --expect-manifest IDENTITY --json
```

Standard output is one verification result (JCS text and one LF). A pipeline needs only the exit code; the members
below explain it. The complete definitions are sections 15 and 16 of the profile.

| Exit | Outcome | What a pipeline should conclude |
| --- | --- | --- |
| 0 | SUCCESS | every check of this run passed; read `assurance.case` to see which checks those were |
| 1 | NEGATIVE | a definitive difference: the expected identity does not match, or a file differs, is missing or is undeclared |
| 3 | INDETERMINATE | some check did not reach a result (unreadable, over a limit, changed during the run); not a pass |
| 2 | REFUSED | an input broke a rule before any content was evaluated (malformed or unsupported manifest, a link, a limit) |
| 66 | NO_INPUT | the root, the manifest or an expectation file does not exist or cannot be read |
| 64, 70 | no result | a usage error, or an internal error; nothing is claimed |
| 73 | the run's own | the result on standard output, or a requested receipt, could not be written; not a pass |
| 130 | INTERRUPTED | the run was stopped by an interrupt or termination request; not a pass |

| Member | Use |
| --- | --- |
| `outcome` | the value the exit code reports |
| `assurance.case`, `assurance.establishes`, `assurance.doesNotEstablish` | what this run does and does not establish, as fixed statement identifiers |
| `expectation.source`, `expectation.comparison` | whether an expected identity was supplied, and whether it matched |
| `manifest.identity.digest` | the identity the verifier computed; the expected value is never written to any output |
| `coverage.scope`, `coverage.complete`, `coverage.counts` | whether the whole declared scope was evaluated, and the per-status counts |
| `findings` | one entry per fact found, with its code, severity and path |

There is no single "verified" member, on purpose. Decide on the exit code and, where it matters, on `assurance.case`.

## What a pass means, and what it never means

| What you ran | `assurance.case` on exit 0 | What it establishes |
| --- | --- | --- |
| `check` with `--expect-manifest` taken from a record you already trust | `CM_COMPLETE_EXPECTED` | integrity relative to that record: the manifest is the one you expected, and the directory holds exactly what it declares |
| `check` with no expectation | `CM_COMPLETE_UNANCHORED` | internal consistency only: the directory agrees with the manifest beside it. Anyone able to change the files could have changed the manifest too |
| `check` with `--expect-sums PKG/MANIFEST.wwip.identity.txt` | `CM_COMPLETE_EXPECTED` as well | the same as no expectation: the package was compared with itself |

The result cannot tell the third row from the first. It records that an expected value was supplied and matched
(`expectation.source`, `expectation.comparison`), and it lists `N_EXPECTATION_SOURCE` in `doesNotEstablish` for every
run that was given one, because the verifier cannot know where a value came from. Whether your record is independent
of the package is something only you know.

No run of either script establishes any of these, and every result says so:

| Property | Why not | What would establish it |
| --- | --- | --- |
| Authenticity | nothing is signed; a pin list is an unsigned file | a signature over the manifest identity or the manifest file, and a binding of the key to a party; a valid signature alone is not enough without a check of who signed |
| Provenance | a digest says what the bytes are, not how they were made | build and source records made for that purpose |
| Freshness | a pinned identity is static: it cannot show that a newer package exists, or that an older one was replayed | an anchor you already hold that changes over time |
| Factual validity | the verifier never reads what the content says | nothing in WWIP |

Never take the expected identity from the package you are checking, from the same download, or from a file produced
by the job that fetched it. Section 2 of the profile keeps these properties apart, and
`packages/evidence-integrity/test/interop-published.test.ts` (T-XP-05) shows the difference on a real package: after a
file, the manifest and the identity file are rewritten to agree, the second and third rows still pass, and only the
first, with an identity held outside the package, fails.

## Several packages: a pin list

A pin list is a text file you keep in your own repository, outside the material being checked:

```text
<128 lower-case hexadecimal characters><two spaces><path of the manifest below the base directory>
```

- one line per package, each ending in LF; UTF-8 without a byte order mark; no blank line, comment, carriage return,
  tab or trailing space;
- the path is a WWIP RelPath (section 6.1): segments of `A-Z a-z 0-9 . _ -` joined by `/`, never absolute, never `.`
  or `..`; the manifest's directory is the package root;
- two paths that are equal after ASCII case folding are refused;
- at most 1,000 lines and 524,288 bytes.

A malformed list is refused whole, with the first failing line and reason; nothing is trimmed, case-converted or
skipped.

```text
node scripts/evidence-pins.ts check --pins evidence.pins --base path/to/acquired/tree [--json]
```

For each line the tool runs the verifier exactly as in "One package" and reads back its exit code and result. It
computes and compares no digest itself, reads no package file and writes no file. With `--json`, standard output is one
report (JCS text and one LF, no JSON number):

| Member | Meaning |
| --- | --- |
| `type`, `reportVersion`, `tool` | `walletwall.evidence-pins.report`, `1`, and the tool's name and version. The report is not a WWIP object and has no identity |
| `pins.admission`, `pins.entries`, `pins.error` | `ADMITTED` with the number of lines, or `REFUSED` or `NOT_READ` with `code`, `reason`, `pathReason` and `line` |
| `entries[].line`, `entries[].path` | the entry's line number and path, in the list's order |
| `entries[].exit` | the entry's exit code: the verifier's, or the code of `condition` |
| `entries[].result` | the verifier's result for that entry, or null. Its canonical text is byte for byte what the verifier wrote; output that is anything else is not taken |
| `entries[].condition` | null, or why the entry has no result of the verifier's own: `PINNED_PATH_NOT_CONFIRMED` (2), `NOT_RUN` (130), `VERIFIER_FAILED` (70) |
| `exit` | the process exit code |

The exit code is the first of 70, 64, 130, 73, 66, 2, 1, 3, 0 found among the entries' exit codes: the profile's own
precedence (EX-2). One missing, refused, differing or unresolved package is therefore never reported as success, and
exit 0 means every entry gave SUCCESS against its pin, with the whole declared scope evaluated and complete. There is
no aggregate verdict beyond that code. Without `--json`
each entry is printed with the verifier's own text (the two lines of counts list their names in sorted order).

Conditions that stop the run before any entry (`entries` is empty):

| Exit | `pins.error.code` |
| --- | --- |
| 66 | `BASE_NOT_FOUND`, `PINS_NOT_FOUND`, `PINS_UNREADABLE` |
| 2 | `BASE_NOT_DIRECTORY`, `PINS_NOT_REGULAR` (a link, a directory or a device), `PINS_CHANGED_DURING_READ`, `PINS_INSIDE_BASE`, `PINS_TOO_LARGE`, `PINS_TOO_MANY_ENTRIES`, `BOM_NOT_ALLOWED`, `INVALID_UTF8`, `PINS_MALFORMED` |

`PINS_INSIDE_BASE` enforces the one part of the trust boundary a tool can see: a pin list that lies inside the tree it
is used on is refused, by its real path and by the identity of every directory above it, so the same directory reached
under another path does not hide it; a list that cannot be shown to lie outside is refused too. It cannot see the
rest. A hard link to the list from inside the tree is not detected. A copy of a package's own identity file kept
somewhere else is used like any other list (T-PIN-09), and a pin list written by the same job that fetched the
packages is no better. Keeping the list under your own review is your part.

`PINNED_PATH_NOT_CONFIRMED` keeps a pinned path from standing for something else. The tool lists each directory from
the base and matches the pinned names exactly, the package root and the manifest's file name included; it never asks
the operating system to resolve a pinned name. A link or junction on the way, a name the directory lists under another
spelling (for example one that differs in case), or a directory that cannot be listed stops that entry before the
verifier runs. A path that does not exist, or a manifest that is itself a link, is left to the verifier, which reports
it in a result of its own.

What the tool leaves out: anything below the base that the list does not name is not examined; the manifest must lie
in its package root (for another layout, call the verifier); there is no receipt option (call the verifier for a
receipt). A directory on a pinned path is read in full when a pinned name is not in it.

## Acquisition is a separate step

Neither script fetches or unpacks anything. Fetch with your own tools, into a new empty directory, then verify
offline. If you unpack an archive, use a tool that refuses entries outside the target directory and refuses links: the
verifier never crosses a link, a junction or a device boundary, and `evidence-pins` refuses a pinned path with a link
or junction on it, but neither can undo what an unpacking step already wrote elsewhere. A git checkout must not convert line endings (`core.autocrlf=false`, or the source's own
`-text` attributes): converted bytes are different bytes, and the result is NEGATIVE, as it should be.

```text
git init wwip && git -C wwip fetch --depth 1 https://github.com/Wallet-Wall/walletwall-copilot <commit you recorded> && git -C wwip checkout --detach FETCH_HEAD
node wwip/scripts/evidence-pins.ts check --pins evidence.pins --base path/to/acquired/tree --json > evidence-check.json
```

## File systems and platforms

- Verification is not race-free. A change made while a run reads the files may go undetected; the verifier detects
  some such changes and reports INDETERMINATE. `evidence-pins` lists the directories on a pinned path before it starts the
  verifier, which acquires the root again; a tree that another process is changing gives no stable answer.
- An interrupt or termination request lets the entry in flight finish and starts no further entry. The entries that
  did not run, and an entry whose verifier the request ended before it could report, are `NOT_RUN`; the exit code is
  130. This is tested on Linux; a test cannot deliver a console control event on Windows, so that path is not tested.
- The same package gives the same result bytes on Linux and on Windows (pinned for a real package by T-XP-03). macOS is
  untested.
- A pinned path that differs from the stored names only in case is never a pass. Where the file system resolves it,
  the entry is refused (`PINNED_PATH_NOT_CONFIRMED`), because the directory lists another spelling; where it does not,
  the path does not exist (NO_INPUT). The first is tested on Windows and the second on Linux; a case-insensitive
  Linux mount is covered by the same rule and is not tested.
- Only a file's default data stream is read. A scope on a network file system, or cloud-file placeholders, can make the
  operating system fetch content while files are read.

## Limits you may meet (recorded for a later WWIP version, not changed here)

- **Names.** A RelPath segment admits only `A-Z a-z 0-9 . _ -`. A tree with other characters in a file name, for example
  the `@` of a scoped package directory, a space or a non-ASCII letter, cannot be declared by a WWIP 0.1 manifest, and a
  pin list cannot name such a path. Widening the grammar changes admission and is a new version.
- **Release records.** `--expect-sums` admits one line whose name ends in the target's file name. Records that name
  something else, or that hold the digest of a canonical form rather than of a file, are not sums files; see
  [`README.md`](README.md).
- **A pin list is not a WWIP object.** It has no identity and cannot be attested. A later version could define an
  expectation list as an object; nothing here anticipates its form.

## Relation to other frameworks

WWIP does not replace signing or provenance frameworks, and these scripts implement none of them. Where they meet:

- An in-toto Statement names its subjects by digest and lists `sha512` among its digest algorithms, so a manifest file
  can be a subject. The digest there is the plain SHA-512 of the file's bytes (`evidence-verify fingerprint`), not the
  manifest identity, which is a tagged value only WWIP defines. The Statement says what is claimed about a subject;
  whether a directory holds exactly what a manifest declares is the question WWIP's `check` answers.
- SLSA provenance describes how and where an artifact was built. It complements a digest; it does not replace the
  comparison, and it makes no claim about what the content says.
- A Sigstore bundle or any other signature can cover that fingerprint. Verifying it means checking who signed against a
  policy, and offline verification needs a trusted root obtained beforehand. WWIP 0.1 defines no signing (section 19).
- The Update Framework names the attacks a static list does not address: rollback, indefinite freeze and mix-and-match.
- `sha512sum -c` checks the files a list names against that list. It does not notice an undeclared file, and a list
  with a line removed still passes.

## Sources

Read for this page; section numbers are those of the cited versions.

| Source | Where | Used for |
| --- | --- | --- |
| NIST FIPS 180-4, Secure Hash Standard (August 2015) | section 6.4 | SHA-512 |
| NIST SP 800-107 Revision 1 (August 2012) | section 4.2, Table 1 | SHA-512 collision and preimage strengths |
| NIST CSWP 39 (update of 2026-06-29), Considerations for Achieving Crypto Agility | sections 3.1, 3.2 | the algorithm is fixed by the version, never negotiated or guessed |
| NIST SP 800-185 (December 2016) | sections 2.3.2, 3.5, 5.1 | domain separation, and why a sequence of strings needs one unambiguous encoding |
| RFC 8785, JSON Canonicalization Scheme (June 2020) | sections 3.1, 3.2.3, 5 | I-JSON input, no duplicate names, sorting, checks before canonicalizing |
| in-toto Attestation Framework, Statement and DigestSet (v1) | fields `subject`, `digest` | subjects matched by digest; `sha512` supported |
| SLSA specification v1.2 | "What SLSA doesn't cover"; "Verifying artifacts" | what provenance does and does not establish |
| Sigstore client specification | sections 1.4, 4.3 | identity policy; trusted root distributed out of band |
| The Update Framework specification v1.0.37 | section 1.5.2 | rollback, freeze and mix-and-match attacks |
| GNU Coreutils manual 9.12 | cksum common options | what `--check`, `--strict` and `--ignore-missing` do |
