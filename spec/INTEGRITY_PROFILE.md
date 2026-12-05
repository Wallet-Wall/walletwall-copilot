# WalletWall Integrity Profile (WWIP) 0.1

**Status: experimental, pre-release and unaudited.** This profile and its reference implementation in this repository
(`packages/evidence-integrity/`, `scripts/evidence-verify.ts`) are an open-source incubation. They have had no
independent professional cryptographic review, they are not a stable or supported release, they are not published as
a package, and nothing in production depends on them. Independent professional review is required before any
production adoption, stable supported distribution or production signing.

This document is the complete text of WWIP 0.1. It names only public WalletWall repositories. Its text is frozen when it
is first merged into `Wallet-Wall/walletwall-copilot`; from then on any change to a rule, value, limit, tag,
vocabulary, schema, statement text or exit code produces a new version (section 1).

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are to be read as in BCP 14 (RFC 2119, RFC 8174) when, and only
when, they appear in capitals. A clause identifier printed in bold marks the one place where that clause is defined;
other sections refer to the clause by its identifier alone.

## 0. Scope, relationship and non-claims

WWIP is a **profile** over three existing public foundations in `Wallet-Wall/walletwall-copilot`, and it changes none
of them:

| Foundation | Where | What WWIP takes from it |
| --- | --- | --- |
| WalletWall Evidence Profile (WWEP) 0.1 | `spec/EVIDENCE_PROFILE.md` | the RFC 8785 canonical form with numbers refused |
| WallPrint 0.2 and its attestation design | `spec/WALLPRINT.md`, `spec/WALLPRINT_ATTESTATIONS.md` | the domain-separated preimage `UTF-8(tag) || 0x00 || UTF-8(canonical JSON)`; the separate-dimensions result model |
| Release-integrity policy v1 | `security/integrity-policy.json`, `spec/VERSIONING.md` | "algorithm means purpose"; SHA-512 for WalletWall-owned current integrity |

WWIP adds what none of them defines: raw file fingerprints, file manifests, declared verification scope, coverage
semantics, verification results and receipts, conformance runs, and the rules for historical records.

**Non-claims.** WWIP and any implementation of it:

- make no claim of FIPS 140 validation. WWIP uses algorithms *specified* by FIPS 180-4 through platform libraries, and
  says nothing about those libraries' validation status;
- make no claim of independent professional audit or certification. None has taken place;
- are not an industry standard. WWIP is a WalletWall profile;
- do not establish authenticity, provenance, freshness, completeness beyond a declared scope, or factual validity
  (section 2);
- provide no authenticated time and no runtime self-attestation of the verifier (section 15.2, RE-6);
- are not race-free: verification detects some concurrent changes and discloses the rest (ID-8, ID-9);
- define no signing operation, key or attestation, and make no post-quantum assurance claim.

## 1. Versioning

This document defines **WWIP 0.1**. Every WWIP object carries its own type and version literals (sections 9 and 15). An
implementation MUST refuse an object whose version it does not implement, and MUST NOT read it under another version.
Changing any rule, value, limit, tag, vocabulary, schema, statement text or exit code produces a new version. An object
made under one version is never reinterpreted under another.

## 2. Properties, kept apart

| Property | Meaning | Established by |
| --- | --- | --- |
| Integrity | these bytes equal the bytes a digest was computed over | a digest comparison |
| Authenticity (origin) | the holder of a key signed exactly these bytes, and a registry binds that key to a party for a purpose | a signature plus a key binding (WallPrint attestation design; not part of WWIP 0.1) |
| Provenance | how, from what and by whom something was produced | build and source records; never a digest |
| Freshness | this is the current state, not an older one | an anchor the verifier already holds; never a digest |
| Completeness | everything in a declared scope was checked, and nothing undeclared is present | WWIP coverage (section 12) over a declared scope (section 10) only |
| Factual validity | what the content says is true | nothing in WWIP |

**R-0.** No WWIP output may state or imply a property outside the column its checks establish. A digest match
establishes integrity relative to the expected value, and nothing else. The assurance statements of section 15.5 are
the only text in which an output states what a run establishes.

## 3. Common encodings

### 3.1 Text inputs

- **TU-1** Text inputs (the manifest, a sums file and the conformance vector file) are decoded only as follows:
  (1) acquisition enforces the role's byte limit before and during the read (AX-3, AX-6); (2) a leading byte sequence
  EF BB BF is refused with BOM_NOT_ALLOWED (it is never stripped); (3) the bytes are decoded as UTF-8 (RFC 3629) by a
  decoder that fails on every ill-formed sequence (overlong forms, encoded surrogates such as ED A0 80, code points
  above U+10FFFF, truncated sequences, stray continuation bytes, CESU-8 pairs) and never substitutes a replacement
  character: failure is INVALID_UTF8; (4) JSON roles are parsed as one JSON value under the RFC 8259 grammar (no
  comments, trailing commas, leading zeros, raw control characters or trailing text), with repeated member names
  refused after escape decoding and with the role's nesting bound, reporting the first problem by text position:
  JSON_SYNTAX, DUPLICATE_MEMBER or NESTING_TOO_DEEP; (5) JSON roles are refused with LONE_SURROGATE when any member name
  or string value contains an unpaired surrogate, which can arise only from a JSON escape such as the escape for
  U+D800.
- **TU-2** Equivalence of JSON values. Admission works on the decoded JSON value. Texts that JSON defines as the same
  value (different whitespace, member order, or escape forms, such as the escape for U+0061 against the letter "a")
  admit to the same value and therefore the same identity. This is the only many-to-one mapping that admission
  performs, and it is not lossy: no two different values become one.

The reference implementation of step (4) is `parseStrictJson(text, maxDepth)` in
`packages/mcp/src/wallprint/strict-json.ts`; its problems map one to one: SYNTAX to JSON_SYNTAX, DUPLICATE_KEY to
DUPLICATE_MEMBER, TOO_DEEP to NESTING_TOO_DEEP. Steps (1) to (3) and (5) belong to the caller.

### 3.2 Scalars

WWIP objects contain **no JSON numbers**. Every scalar is a string, `true`, `false` or `null`. Quantities and counts
are decimal strings.

### 3.3 Primitive grammars

| Name | Grammar |
| --- | --- |
| `Hex512` | exactly 128 characters `[0-9a-f]` |
| `Hex256` | exactly 64 characters `[0-9a-f]` |
| `DecU64` | `0`, or `[1-9][0-9]{0,19}` with value at most 18446744073709551615 |
| `Id` | `[a-z0-9][a-z0-9._-]{2,127}` |
| `VersionText` | `[0-9A-Za-z][0-9A-Za-z.+-]{0,63}` |
| `RelPath` | section 6.1 |
| `PathRef` | NP-3 |
| `UtcSeconds` | `YYYY-MM-DDTHH:MM:SSZ` (RFC 3339, UTC, whole seconds) |

Upper-case hex, a `0x` prefix, whitespace, a sign or a leading zero is refused, never normalized.

### 3.4 JCS-WW

- **TU-4** **JCS-WW** is RFC 8785 restricted as WWEP 0.1 restricts it: only `null`, booleans, strings, arrays and plain
  objects (every number refused); members ordered by UTF-16 code units (RFC 8785 section 3.2.3), never by locale
  collation; nesting at most 64. Strings MUST NOT contain an unpaired surrogate; JCS-WW imposes no other character
  restriction. (I-JSON, RFC 7493 section 2.1, also excludes noncharacters; WWIP does not, and TU-3 makes the difference
  unobservable in every WWIP object.) The reference implementation is `canonicalize(value)` in
  `packages/mcp/src/canonical.ts`, in its default mode. Where a WWIP or WallPrint descriptor says
  `"canonicalization": "RFC8785"`, it means JCS-WW.

### 3.5 ASCII-only objects and no lossy transformation

- **TU-3** Every member name and string value of an admitted manifest, and of every result, receipt and conformance-run
  object that a conforming implementation emits, consists only of characters from U+0020 to U+007E. Admission
  enforces this for manifests through the closed schema and the grammars (a non-ASCII member name is an unknown member;
  a non-ASCII value fails its grammar); the output builders enforce it through closed vocabularies, RelPath, PathRef,
  hexadecimal, decimal strings and the verifier name and version grammars. Consequences: the canonical text of every
  WWIP object is ASCII, so the UTF-8 conversion inside the shared preimage primitive (TU-6) is exact; no WWIP string
  changes under any Unicode normalization form; no noncharacter occurs.
- **TU-5** No step of admission, enumeration, matching or output applies Unicode normalization, case folding,
  trimming, newline conversion, BOM removal or replacement-character substitution to any input. File-system names are
  handled as bytes (NP-1). A command-line path argument that the runtime may have received lossily is refused (NP-8).

## 4. Algorithms: versioned admission, no fallback

| Object | Identity digest | Digest members admitted |
| --- | --- | --- |
| Raw file fingerprint (L0) | SHA-512 of the file bytes (section 7) | -- |
| Manifest 0.1 | SHA-512 of its L1 preimage, tag `walletwall.integrity/0.1/manifest` (section 8) | per entry: `sha512` (required), `sha256` (optional compatibility value) |
| Receipt 0.1 | SHA-512 of its L1 preimage, tag `walletwall.integrity/0.1/verification-receipt` | -- |

- **A-1** The algorithm, canonicalization and domain tag are selected by the object's type and version, or for L0 by
  the operation. **No field value selects an algorithm.**
- **A-2** A digest member a version does not define is an unknown member, refused at admission (UNKNOWN_MEMBER). There
  is no "unsupported algorithm" path that could fall back to another algorithm.
- **A-3** An expectation supplied from outside is a hex value only, and its meaning is fixed by the operation (EP-2). A
  value of the wrong length for the operation is refused; it is never tried as another algorithm.
- **A-4** `sha256` in a manifest entry is a compatibility value for files an external system addresses by SHA-256. It is
  verified when present, a mismatch is a finding, and it never substitutes for `sha512`.
- **A-5** Ethereum Keccak-256 and other protocol-bound algorithms are outside WWIP. WWIP never relabels or converts them.
- **A-6** Admitting another algorithm requires a new WWIP version, its vectors, and independent review.

## 5. What each field is bound by

| Object | Fixed by its version | Inside its commitment preimage | Supplied from outside as an expectation | Authenticated by a signature | Unsigned information |
| --- | --- | --- | --- | --- | --- |
| Raw file (L0) | algorithm SHA-512; no canonicalization; no domain | the file's byte content | the expected 128-hex value, if any | nothing in 0.1 | the file's name, path, size, timestamps, permissions and alternate streams |
| Manifest 0.1 | JCS-WW; tag `walletwall.integrity/0.1/manifest`; admitted members; limits | **every member**: `type`, `manifestVersion`, `subject`, every entry's `path`, `bytes`, `sha512`, `sha256`, `selfPath`, `sidecarPaths` | the expected manifest identity (128 hex), if any | nothing in 0.1; a future attestation over the manifest identity is reserved (section 19) | the manifest file's own name, location and file-system metadata |
| Verification result 0.1 | schema and vocabulary | not committed (a local output) | -- | nothing | **everything**: a report by the software that produced it |
| Receipt 0.1 | JCS-WW; tag `walletwall.integrity/0.1/verification-receipt` | every member | -- | nothing | **everything**: a receipt is the verifier's own unsigned report |

Unsigned information MUST NOT be described as authenticated. When the expected value is supplied from outside, a match
establishes only that the bytes equal the value the user supplied (section 13).

## 6. Paths

### 6.1 Grammar

```text
RelPath  = Segment *( "/" Segment )            ; 1 to 16 segments, at most 240 bytes in total
Segment  = 1*64( ALPHA / DIGIT / "." / "_" / "-" )
```

A segment MUST NOT be `.` or `..`, MUST NOT begin with `-`, and MUST NOT end with `.`. A segment whose **stem** (the
characters before its first `.`, or the whole segment if it has none) equals, ignoring ASCII case, `CON`, `PRN`, `AUX`,
`NUL`, `COM0` to `COM9` or `LPT0` to `LPT9` is refused. The alphabet excludes spaces, `:`, `\`, `~`, `$` and every
non-ASCII character. Paths are case-sensitive byte strings.

### 6.2 Rules over a manifest's declared paths

The declared paths are every `files[].path`, the `selfPath`, and every `sidecarPaths` entry. The **declared order D**
is: the `files` paths by index, then `selfPath`, then the `sidecarPaths` by index. "Segment prefix" means a proper
prefix ending at a segment boundary: `a` is a segment prefix of `a/b`, and no path is a segment prefix of itself. The
path-set checks (admission class C9) are, in check order:

| Code | Defined as | Pointer |
| --- | --- | --- |
| NOT_SORTED | the first index i at or above 1, in `files` and then in `sidecarPaths`, whose path is byte-wise less than the path at i - 1 | the array element at i: `/files/i` or `/sidecarPaths/i` |
| DUPLICATE_PATH | the first index i at or above 1, in `files` and then in `sidecarPaths`, whose path is byte-equal to the path at i - 1 | the array element at i: `/files/i` or `/sidecarPaths/i` |
| CASE_FOLD_COLLISION | the first j in D for which some i before j has, for some k, a k-segment prefix equal to j's k-segment prefix under ASCII case folding but not byte-equal to it | the element j: `/files/i`, `/selfPath` or `/sidecarPaths/i` |
| PATH_PREFIX_CONFLICT | the first j in D for which some i before j is a segment prefix of j, or j is a segment prefix of i | the element j: `/files/i`, `/selfPath` or `/sidecarPaths/i` |
| SELF_PATH_CONFLICT | `selfPath` is byte-equal to a `files` path or a `sidecarPaths` path | `/selfPath` |
| SIDECAR_CONFLICT | the first sidecar index j whose path is byte-equal to a `files` path | `/sidecarPaths/j` |

Together these make the declared paths byte-unique, case-fold consistent (`a.txt` beside `A.txt`, and `Docs/x` beside
`docs/y`, are refused), free of file-and-directory conflicts (`a` beside `a/b`), sorted strictly ascending by bytes
inside `files` and inside `sidecarPaths`, and they keep `selfPath` apart from both lists. Each code is reachable: a
duplicate inside one list is never "less than" its predecessor, so NOT_SORTED does not hide DUPLICATE_PATH; equal paths
across lists are not segment prefixes, so PATH_PREFIX_CONFLICT does not hide SELF_PATH_CONFLICT or SIDECAR_CONFLICT.

### 6.3 Why (informative)

Measured on Windows 11 with Node 24.16: a name that differs only in case opens the same file; 8.3 short names resolve;
an alternate data stream can be written and is invisible to directory listing. Win32 path normalization strips trailing
dots and spaces and maps reserved device names for programs that do not use namespaced paths. Linux file systems are
usually case-sensitive; macOS's default file system is case-insensitive. The grammar and the set rules make every
declared path mean one thing on every common platform and in every common tool.

## 7. L0: raw file fingerprints

`digest = SHA-512(the bytes of the file's default data stream)`, with no transformation: no newline conversion, BOM
removal, decompression, Unicode normalization or archive expansion. The output descriptor is
`{ "digestAlgorithm": "SHA-512", "canonicalization": "NONE", "domain": null, "digest": "<Hex512>" }`. The text form is
GNU `sha512sum` output (`<Hex512>`, two spaces, the name, LF), so operating-system tools reproduce it. An L0 digest has
no domain separation by design, so it MUST NOT be signed directly; a future attestation would sign an L1 object that
contains it.

- **R-5** Default data stream only. Alternate data streams, extended attributes, resource forks, permissions,
  ownership and timestamps are not verified content. WWIP verifies the default data stream only (limitation
  DEFAULT_STREAM_ONLY).
- **R-6** Non-regular entries are never read: no FIFO, socket, device or directory content is hashed. On POSIX,
  `O_NONBLOCK` keeps a FIFO swapped in after enumeration from blocking the open (AX-4, S4).
- **R-7** Archives are never extracted or inspected. An archive is a regular file and is fingerprinted as bytes.

## 8. L1: structured commitments and the domain registry

```text
preimage = UTF-8(tag) || 0x00 || UTF-8(JCS-WW(object))
digest   = SHA-512(preimage)
```

This is the construction of WallPrint's `domainSeparatedPreimage` (`spec/WALLPRINT_ATTESTATIONS.md`), with SHA-512 as the
digest. The tag is fixed by the object's type and version; it is never read from the object.

| Tag | Object | Status in WWIP 0.1 |
| --- | --- | --- |
| `walletwall.integrity/0.1/manifest` | manifest 0.1 identity | active |
| `walletwall.integrity/0.1/verification-receipt` | receipt 0.1 identity | active |
| `walletwall.integrity/0.1/merkle-leaf`, `walletwall.integrity/0.1/merkle-node` | -- | reserved |
| `walletwall.integrity/0.1/statement` | -- | reserved |
| every `walletwall.wallprint.attestation/...`, `walletwall.wallprint.trust-checkpoint/...` and WallPrint governance tag | WallPrint | owned by the WallPrint specification; never used by WWIP |

Registry rules: tags are ASCII without `0x00`; no registered tag equals or is a prefix of another; a tag is added only by
a new WWIP version. Canonical JSON contains no raw `0x00`, so the first `0x00` is the only boundary, and a preimage is
never valid JSON.

- **TU-6** The shared primitive `domainSeparatedBytes(tag, canonicalText)` (`packages/mcp/src/preimage.ts`) is called
  only with a tag from this registry and with text returned by `canonicalize` for an admitted manifest or for an output
  object. The primitive itself checks neither argument (by design, to keep WallPrint's signed bytes unchanged); these
  preconditions are the caller's.

**Descriptor rules.** A descriptor is an output form. It never selects an algorithm. `canonicalization` is `NONE`
exactly when `domain` is `null` (L0). `RFC8785` (JCS-WW) requires `domain` to be the registry tag of the object's type
and version.

## 9. Manifest 0.1

### 9.1 Schema (closed: no other member is admitted at any level)

| Member | Required | Value |
| --- | --- | --- |
| `type` | yes | `"walletwall.integrity.manifest"` |
| `manifestVersion` | yes | `"0.1"` |
| `subject` | yes | `{ "kind": Kind, "id": Id }`, both required; Kind is one of `RELEASE`, `EVIDENCE_PACKAGE`, `DATASET_EXPORT`, `PUBLICATION`, `ASSURANCE_ARTIFACT` |
| `files` | yes | array of 1 to 10,000 FileEntry |
| `selfPath` | no | RelPath: where the manifest itself sits in the scope (section 10) |
| `sidecarPaths` | no | array of 1 to 8 RelPath: files that carry expectations or future attestations for this manifest (section 10) |

FileEntry: `path` (RelPath, required), `bytes` (DecU64, required), `sha512` (Hex512, required), `sha256` (Hex256,
optional). Maximum nesting: 3 (root object, `files` array, entry object).

An admitted manifest's **identity** is the L1 digest of the parsed object (section 8).

### 9.2 Admission (deterministic; exactly one error is reported)

The manifest is checked in this order. The first failing check is the run's only manifest error: it is reported once
in `manifest.error` and once as a finding with role MANIFEST, and the run stops (LC-2).

| # | Check (AX for steps 1 to 9) | Class | Code on failure |
| --- | --- | --- | --- |
| 1 | `lstat` of the path argument, final component not followed | C0 | INPUT_NOT_FOUND; INPUT_UNREADABLE (reason) |
| 2 | the entry is not a link | C0 | INPUT_IS_LINK |
| 3 | the entry is a regular file | C0 | INPUT_WRONG_TYPE (DIRECTORY or OTHER) |
| 4 | the entry's identity is available (ID-2) | C0 | INPUT_IDENTITY_UNAVAILABLE |
| 5 | the `lstat` size is at most `manifestTextBytes` | C1 | MANIFEST_TOO_LARGE |
| 6 | open read-only | C0 | INPUT_UNREADABLE (reason); INPUT_CHANGED_DURING_READ (POSIX: the final component became a link) |
| 7 | the handle is a regular file with the identity and size seen at step 1 | C0 | INPUT_CHANGED_DURING_READ |
| 8 | bounded read: exactly the handle's size is read, never more than the limit + 1 | C0 | INPUT_UNREADABLE (IO); INPUT_CHANGED_DURING_READ |
| 9 | after reading, the handle's identity, size, modification time and change time are unchanged | C0 | INPUT_CHANGED_DURING_READ |
| 10 | the text does not begin with EF BB BF | C2 | BOM_NOT_ALLOWED |
| 11 | strict UTF-8 (TU-1) | C2 | INVALID_UTF8 |
| 12 | strict JSON with nesting bound 3 (TU-1 step 4): the first problem by text position | C3 | JSON_SYNTAX; DUPLICATE_MEMBER; NESTING_TOO_DEEP |
| 13 | no unpaired surrogate in any member name or string value | C3a | LONE_SURROGATE |
| 14 | selector | C4 | NOT_AN_OBJECT; WRONG_TYPE; UNSUPPORTED_VERSION |
| 15 | root shape | C5 | UNKNOWN_MEMBER; MISSING_MEMBER; NUMBER_NOT_ALLOWED; WRONG_JSON_TYPE |
| 16 | counts | C6 | FILES_EMPTY; TOO_MANY_FILES; SIDECARS_EMPTY; TOO_MANY_SIDECARS |
| 17 | nested shape | C7 | UNKNOWN_MEMBER; MISSING_MEMBER; NUMBER_NOT_ALLOWED; WRONG_JSON_TYPE |
| 18 | values | C8 | INVALID_KIND; INVALID_ID; INVALID_PATH (reason); INVALID_DECIMAL; DECIMAL_OUT_OF_RANGE; INVALID_HEX |
| 19 | path set (section 6.2) | C9 | NOT_SORTED; DUPLICATE_PATH; CASE_FOLD_COLLISION; PATH_PREFIX_CONFLICT; SELF_PATH_CONFLICT; SIDECAR_CONFLICT |

Order inside classes C4 to C9:

- **A-ORDER-1** Code-major order. Inside a class, the codes are tried in the listed order; for each code, the class's
  scope is traversed in the order of A-ORDER-2; the first occurrence of the first code that occurs anywhere is reported.
- **A-ORDER-2** Traversal: root members in the schema order `type`, `manifestVersion`, `subject`, `files`, `selfPath`,
  `sidecarPaths`; then `subject` (`kind`, `id`); then `files` by index, each entry's members in the order `path`,
  `bytes`, `sha512`, `sha256`; then `selfPath`; then `sidecarPaths` by index. Members not in the schema are visited
  after the schema members of their object, in ascending order of their names' UTF-16 code units.
- **A-ORDER-3** C4: NOT_AN_OBJECT when the value is not a JSON object; WRONG_TYPE when `type` is absent, is not a string
  or is not exactly `walletwall.integrity.manifest`; UNSUPPORTED_VERSION when `manifestVersion` is absent, is not a
  string or is not exactly `0.1`.
- **A-ORDER-4** C5 (the root object) and C7 (`subject`, the `files` array, each entry, and the `sidecarPaths` array):
  UNKNOWN_MEMBER is any member not in the schema of its object; MISSING_MEMBER is a required member that is absent;
  NUMBER_NOT_ALLOWED is a JSON number where the schema expects anything; WRONG_JSON_TYPE is any other JSON type that the
  schema does not allow there. The members and elements of an unknown member, and of a value of the wrong JSON type, are
  never inspected (an array inside `files` is WRONG_JSON_TYPE at its own pointer, whatever it holds). C6 runs only when
  C5 passed, so
  `files` is an array and `sidecarPaths`, when present, is an array.
- **A-ORDER-5** C8: INVALID_PATH carries the first applicable reason in this order, evaluated over the whole path:
  EMPTY_SEGMENT, DOT_SEGMENT, TRAILING_DOT, LEADING_HYPHEN, CHARACTER, SEGMENT_TOO_LONG, TOO_MANY_SEGMENTS,
  PATH_TOO_LONG, RESERVED_NAME; each reason is tested against every segment before the next reason is tried, so `-a/b.`
  is TRAILING_DOT. INVALID_HEX applies to `sha512` (not Hex512) and to `sha256` (not Hex256).
  INVALID_DECIMAL applies when `bytes` is not `0` or `[1-9][0-9]{0,19}` (so 21 or more digits are INVALID_DECIMAL);
  DECIMAL_OUT_OF_RANGE when it has that form but exceeds 18446744073709551615. INVALID_KIND applies to `subject.kind`, INVALID_ID to `subject.id`.

Pointers (JSON Pointer, RFC 6901, built from schema member names and decimal indices):

- **A-PTR-1** Classes C0, C1, C2, C3 and C3a: `pointer` is null.
- **A-PTR-2** C4: NOT_AN_OBJECT has pointer "" (the whole value); WRONG_TYPE has `/type`; UNSUPPORTED_VERSION has
  `/manifestVersion`.
- **A-PTR-3** C5 and C7: UNKNOWN_MEMBER has the pointer of the object that contains the unknown member ("" for the
  root), never a pointer that names it; the other codes have the pointer of the member or element concerned.
- **A-PTR-4** C6: `/files` or `/sidecarPaths`. C8: the member concerned. C9: as in section 6.2.
- **A-PTR-5** No error, finding or diagnostic ever repeats an input value.

Admission reads only the manifest text (AX-1); it performs no other file-system access.

## 10. Declared scope

- **D-2 Content.** The scope is every entry reachable from the scope root through directories on the root's device only
  (FB-4, FB-5). Links, junctions and other entries the platform reports as links are entries in their own right and are
  never traversed.
- **D-3 Closed exclusion set.** Exactly two kinds of declared path are excluded from coverage, and each exclusion is
  reported: the `selfPath` and the `sidecarPaths`. **Nothing else is excluded**: not version-control directories, not
  operating-system metadata files, not editor files. There are no pattern, glob or command-line exclusions in 0.1.
- **D-4 Self.** If `selfPath` is declared, the file there must hold exactly the manifest text being verified (AX-11).
  If `selfPath` is not declared and the manifest file sits inside the scope, the manifest is an ordinary undeclared entry
  (EXTRA_FILE). This resolves the circularity: a manifest cannot contain its own digest, but it can declare its own
  location, and that declaration is committed in its identity.
- **D-5 Sidecars.** A declared sidecar is located, never opened, and its content is not verified by this manifest
  (AX-12).
- **D-6 Detached expected-digest files.** A file used as the expectation source (section 13) that lies inside the scope
  MUST be a declared sidecar; otherwise it is an EXTRA_FILE.
- **D-7 Outputs.** Receipts MUST be written outside the scope (AX-13). AX-13 checks the receipt path at fixed points
  before the receipt is created; while nothing rearranges the destination or the scope (RE-11), the verifier never adds
  a file to the scope it is verifying. WWIP claims no atomic path-containment guarantee (AX-13 f).
- **D-8 Directories.** Directories are not coverage entries. An empty directory in scope carries the notice
  EMPTY_DIRECTORY.

## 11. File-system admission, names, boundaries and identity

The offline verifier uses the runtime's portable file-system API and `node:crypto` only. It introduces no native
dependency and no platform-specific cryptographic implementation (ID-10).

### 11.1 Threat model for the file system

- **TM-1** In scope: a party controlling a download location or mirror, and an untrusted evidence producer. The producer
  controls, before the run, every name, type, link, junction, hard link, size and byte in the scope, and the manifest
  and sums files. For every such scope, the verifier MUST produce the outcome this profile specifies.
- **TM-2** Out of scope, disclosed: a process with the verifying user's privileges that changes the scope during the
  run, and the machine's owner; also a runtime or operating system that does not behave as documented. WWIP detects some
  concurrent activity (ID-8, FB-3), discloses NOT_RACE_FREE, and never claims prevention. Verification is not race-free
  on any platform.
- **TM-3** I/O that the operating system performs on the verifier's behalf. The verifier's own code transmits nothing:
  no network module is reachable from it. That does not, and cannot, cover I/O that the operating system performs to
  deliver a file the verifier reads: a scope on a network file system, or a cloud-file placeholder that the system
  downloads when it is opened (ID-11). The user's choice of scope decides this; WWIP discloses it.

### 11.2 Auxiliary reads

- **AX-1** Definition. An auxiliary read is every read of file content other than step S7 of a declared file and step
  T7 of a FINGERPRINT target. The list is closed: the manifest (role MANIFEST), a sums file (role EXPECTATION_FILE), the
  self file at `selfPath` (AX-11), and the conformance vector file (role VECTOR_FILE, command `vectors` only). Entries
  that are inspected but never read: declared sidecars (AX-12), extra entries, directories (listed, never read as
  files), and the receipt path (AX-13). No command takes a receipt as input (RE-9).
- **AX-2** Entry check. The path argument is examined with `lstat` (no follow, 64-bit identity). The first failing
  condition decides: the entry does not exist (INPUT_NOT_FOUND); any other `lstat` error (INPUT_UNREADABLE with reason
  PERMISSION, BUSY, IO or PLATFORM_PATH_LIMIT); the entry is reported as a link, including a junction (INPUT_IS_LINK);
  the entry is not a regular file (INPUT_WRONG_TYPE, reason DIRECTORY or OTHER); its identity is unavailable
  (INPUT_IDENTITY_UNAVAILABLE, ID-2). Components above the final one are resolved by the operating system; the final
  component is never followed.
- **AX-3** Size precheck. The `lstat` size MUST be at most the role's limit (LM-1): otherwise the role's TOO_LARGE code
  (MANIFEST_TOO_LARGE, EXPECTATION_TOO_LARGE, VECTOR_FILE_TOO_LARGE) is reported and no byte is read.
- **AX-4** Open. The file is opened read-only. On POSIX the flags `O_NOFOLLOW` and `O_NONBLOCK` are used, so a link or a
  FIFO swapped in after AX-2 can neither redirect nor block the open; an open refused because the final component is now
  a link is INPUT_CHANGED_DURING_READ. Windows provides neither flag; AX-5 detects a replacement there. Any other open
  error is INPUT_UNREADABLE with its reason (an entry that no longer exists: VANISHED).
- **AX-5** Handle check. `fstat` on the handle MUST report a regular file with an identity equal to the one seen at AX-2
  (ID-1) and the same size; otherwise INPUT_CHANGED_DURING_READ.
- **AX-6** Bounded read. The content is read through the handle in chunks of at most `hashChunkBytes`, until end of file,
  and never more than the role's limit + 1 bytes in total. A read error is INPUT_UNREADABLE (IO). A total that differs
  from the handle's size is INPUT_CHANGED_DURING_READ. No whole-file read without a bound is ever made.
- **AX-7** Stability. After reading, `fstat` on the handle MUST report the same identity, size, modification time and
  change time as at AX-5; otherwise INPUT_CHANGED_DURING_READ. The handle is then closed.
- **AX-8** Decoding by role. MANIFEST and VECTOR_FILE: TU-1. EXPECTATION_FILE: TU-1 steps 2 and 3, then EP-4. The self
  file is compared as bytes and never decoded (AX-11).
- **AX-9** Disclosure. No error, finding or diagnostic contains file content or an expected value. Results and receipts
  identify command inputs only by role, never by operating-system path (OS-6).
- **AX-10** Acquisition order. `check`: the scope root (FB-1, FB-2), then the receipt inside-scope test (AX-13 d), then
  the manifest (section 9.2), then the expectation (the sums file by EP-4, or the argument value by EP-3). `fingerprint`:
  the expectation (the sums file or the argument value), then the target (FP-2). `vectors`: the vector file (section
  15.3). The first failure stops the run (LC-2); inputs later in the order are not read, and an unread manifest has
  admission NOT_READ.
- **AX-11** The self file. It is located through the enumeration records (FB-7), never by asking the operating system
  to resolve `selfPath`, and it is decided in EVALUATION before any declared file. Absent: SELF_PATH_ABSENT. Its name
  is not recorded and a directory on its path has an incomplete listing (S2): EXCLUDED_PATH_UNREADABLE
  (DIRECTORY_UNREADABLE). Not a regular file on the root's device: EXCLUDED_PATH_NOT_REGULAR with reason DIRECTORY,
  LINK, OTHER, DEVICE_BOUNDARY or PATH_COMPONENT. A regular file whose enumeration size differs from the length of the
  manifest text: SELF_PATH_CONTENT_DIFFERS, without reading it. Otherwise it is read by AX-4 to AX-7 with the
  manifest's limit, through its enumerated path bytes, and with the enumeration identity as the identity to match; a
  failure there is EXCLUDED_PATH_UNREADABLE (reason PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT, VANISHED or CHANGED);
  then its bytes are compared with the manifest text: equal is EXCLUDED_SELF, different is SELF_PATH_CONTENT_DIFFERS.
- **AX-12** Sidecars. Each is located through the enumeration records and is never opened. Absent: SIDECAR_ABSENT. Its
  name is not recorded and a directory on its path has an incomplete listing: EXCLUDED_PATH_UNREADABLE
  (DIRECTORY_UNREADABLE). A regular file on the root's device: EXCLUDED_SIDECAR. Otherwise: EXCLUDED_PATH_NOT_REGULAR with
  the applicable reason. A sidecar that is also the sums file of the run was read once, as role EXPECTATION_FILE,
  through its command-line path in ACQUISITION; as an exclusion it is still only located, never re-read.
- **AX-13** The receipt path. (a) The final component MUST NOT exist as any kind of entry, including a dangling link
  (`lstat`): otherwise OUTPUT_EXISTS. (b) The path MUST be representable (NP-8). (c) The parent MUST exist and be a
  directory, after the operating system resolves it: otherwise OUTPUT_PARENT_INVALID. (d) For `check`, after the scope
  root is acquired: the parent's real path MUST NOT equal the scope root's real path or have it as a segment prefix, and
  no directory on the chain from the parent's real path up to the file-system root may have an identity equal to the
  scope root's identity. If the identity of the parent or of any directory on that chain is unavailable, the parent
  cannot be shown to lie outside the scope, and the check fails closed. Any failure of (d) is OUTPUT_INSIDE_SCOPE. The
  identity test catches what a real-path test misses, such as a bind mount of the scope elsewhere. (e) Writing follows
  RE-4. Checks (a) to (c) run in stage OUTPUT_PREFLIGHT, before any input is read; (d) runs in ACQUISITION. (f) Each
  check holds for the paths as they were when it ran; the receipt is created later (RE-4). WWIP claims no atomic
  path-containment guarantee: if the destination or the scope is rearranged between the checks and the creation (for
  example a directory on the receipt path replaced by a link into the scope), the file may be created elsewhere,
  including inside the scope. Exclusive creation still never replaces an existing entry, and the result the receipt
  accompanies was assembled before the receipt step began (RE-11).

### 11.3 Names and their representation

- **NP-1** Lossless names. Enumeration obtains every entry name as the platform's lossless name bytes: on POSIX, the
  bytes the file system returned; on Windows, the WTF-8 encoding of the UTF-16 name, which keeps an unpaired surrogate as
  a distinct three-byte sequence. Every later operation on the entry (`lstat`, open, the S8 re-check) addresses it by the
  root's real path joined with these name bytes. A name decoded to text is never used for matching, for a file-system
  operation, or as the basis of a reported path (I-21). Measured on Windows 11 with Node 24.16: with buffer-encoded
  names, names containing U+D800 and U+DC00 were returned as the distinct bytes ED A0 80 and ED B0 80, and both files
  were reached through those bytes; in the default text mode both names became the same string (three U+FFFD
  characters), which then reached neither file.
- **NP-2** Name classes. A name is (a) a name that is by itself a RelPath: one `Segment` that meets every rule of
  section 6.1 (alphabet, length, not `.` or `..`, no leading hyphen, no trailing dot, no reserved stem); (b) another well-formed UTF-8 name (spaces,
  non-ASCII letters, trailing dots, and so on); or (c) not well-formed UTF-8: an unrepresentable name (invalid bytes on
  POSIX; an unpaired surrogate on Windows). Only class (a) names can match a declared path, because declared paths are
  ASCII RelPaths.
- **NP-3** PathRef. A result reports a scope entry's relative path as its RelPath when every segment is of class (a) and
  the path meets the RelPath limits (16 segments, 240 bytes); otherwise as the string `~hex:` followed by the lowercase
  hexadecimal of the entry's relative path bytes (the name bytes of each level joined by the byte 2F). The character `~`
  is outside the RelPath alphabet, so the two forms never coincide; both are ASCII (TU-3); the mapping is injective on
  each platform; and an unrepresentable or misleading name (for example one with bidirectional controls) is never
  printed as text. Paths are sorted by the bytes of this string (OS-3).
- **NP-4** Matching. A declared path matches an entry if and only if its bytes equal the entry's relative path bytes.
- **NP-5** Normalization. WWIP applies no Unicode normalization. Canonically equivalent but different names are
  different entries (measured: an NFC and an NFD spelling of one name were two distinct files on NTFS). On a file system
  that normalizes names or is normalization-insensitive, the name WWIP sees is the one enumeration returns, and it is
  matched byte for byte.
- **NP-6** Case. Matching is byte-exact. An entry whose name differs from a declared path only in case is an extra entry,
  and the declared path is MISSING. A file system that folds Unicode case cannot make a non-ASCII on-disk name match an
  ASCII declared path, because WWIP never asks the operating system to resolve a declared name.
- **NP-7** Windows name forms. Names with a trailing dot or space, and reserved device names such as `CON`, can exist on
  Windows when created through namespaced paths; Node lists them and reaches each as a distinct file (measured). The
  RelPath grammar refuses all of these forms for declared paths, so on disk they are always extra entries, reported by
  PathRef when they are not Segments. Short (8.3) names are never enumerated and never matched.
- **NP-8** Command-line paths. Path arguments (the scope root, the manifest, a sums file, the target and the receipt
  path) are operating-system paths, not RelPaths, and the operating system resolves them. A path argument that contains
  U+FFFD or an unpaired surrogate is refused with ARGUMENT_NOT_REPRESENTABLE (exit 64), because the runtime may have
  substituted U+FFFD for something it could not represent, and the verifier would then open a different file than the
  one named. Measured on Windows with Node 24.16: arguments containing U+D800, U+DC00 and U+FFFD all arrived as the same
  string containing one U+FFFD.

### 11.4 The scope boundary

- **FB-1** Root acquisition. The scope root argument is examined with `lstat`, final component not followed. The first
  failing condition decides, with role SCOPE_ROOT: it does not exist (INPUT_NOT_FOUND); another `lstat` error
  (INPUT_UNREADABLE); it is reported as a link or junction (INPUT_IS_LINK); it is not a directory (INPUT_WRONG_TYPE,
  reason NOT_A_DIRECTORY); its identity is unavailable (INPUT_IDENTITY_UNAVAILABLE). A root that cannot be listed when
  ENUMERATION starts is INPUT_UNREADABLE with role SCOPE_ROOT.
- **FB-2** Ancestry. Components above the root may be links, junctions or mount points; they are resolved exactly once.
  Immediately after FB-1, the verifier computes the root's canonical real path and the identity of that real path; the
  identity MUST equal FB-1's (ID-1; otherwise INPUT_CHANGED_DURING_READ, role SCOPE_ROOT). Every later scope operation
  uses this real path, and the argument is never resolved again for an operation. The real path never appears in an
  output.
- **FB-3** Root stability. At the end of ENUMERATION and again at the end of EVALUATION, the verifier resolves the
  argument's real path again and reads the identity of the recorded real path. A different real path, a different
  identity, an unavailable identity or a failure to resolve is SCOPE_ROOT_CHANGED (severity INVALIDATING). At the first
  check it stops the run before EVALUATION starts (scope NOT_EVALUATED); at the second it is recorded after EVALUATION
  (scope PARTIAL). Either way the outcome is INDETERMINATE (LC-6), whatever other findings exist, unless the run is
  interrupted, because the evaluation may describe a different tree.
- **FB-4** Traversal. Enumeration descends only into entries that `lstat` reports as directories, that are not links,
  and that lie on the root's device. Links, junctions and every entry the platform reports as a link are entries in
  their own right and are never traversed.
- **FB-5** Device boundaries. An entry whose device differs from the root's lies beyond a device boundary (for example a
  mount point). It is never traversed or opened. A declared path at it is NOT_REGULAR_FILE with reason DEVICE_BOUNDARY
  (S3); a declared path below it is NOT_REGULAR_FILE with reason PATH_COMPONENT (S2); a declared exclusion at or below it
  is EXCLUDED_PATH_NOT_REGULAR; an undeclared one is EXTRA_NON_REGULAR with reason DEVICE_BOUNDARY. On Windows, other
  volumes are reachable only through mount-point reparse points, which are reported as links and are never traversed; a
  bind mount on the same device is not a device boundary and is traversed as an ordinary directory.
- **FB-6** Canonical traversal and enumeration limits. Traversal is depth-first in pre-order, starting at the root.
  Each directory's names are read completely, each name counting towards `scopeEntries` as it is read (exceeding it
  refuses the run at once: SCOPE_TOO_LARGE, reason ENTRIES); the names are then sorted by their bytes and processed in
  that order. For each name, in this order: a depth above `scopeDepth` refuses the run (DEPTH); a relative path longer
  than `entryPathBytes` refuses it (ENTRY_PATH_LENGTH); the running total of relative-path bytes above `scopePathBytes`
  refuses it (SCOPE_PATH_BYTES); `lstat` (no follow, 64-bit identity) failing makes the parent's listing incomplete (the
  parent is recorded as unreadable with the error's reason) and the name is not recorded; an unavailable identity of the
  entry, whatever its type (directories included), refuses the run (IDENTITY_UNAVAILABLE, path = the entry's PathRef);
  a directory on the root's device is then traversed, and one that cannot be listed is recorded as unreadable with its
  reason, and traversal continues with the next name. Every refusal stops the run at once, so the work is bounded, and
  the reported reason depends only on the tree, not on the order in which the operating system lists names.
- **FB-7** Records. Enumeration records, for every entry below the root: its relative path bytes, its depth, its type
  (DIRECTORY, REGULAR, LINK or OTHER), whether it lies beyond a device boundary, its identity, its size and, for
  directories, whether its listing was complete and whether it was empty; for the root and for every directory whose
  listing failed or was incomplete, the reason. These records are the only source for steps S2 and S3, for the
  exclusions (AX-11, AX-12), for extra entries, for EMPTY_DIRECTORY, for SCOPE_DIRECTORY_UNREADABLE and for aliasing
  (ID-3 to ID-5). ENUMERATION itself emits only the findings that stop it (SCOPE_TOO_LARGE, IDENTITY_UNAVAILABLE,
  INPUT_UNREADABLE for the root); every other observation is reported from the records in CLASSIFICATION (LC-1).

### 11.5 Identity

- **ID-1** Identity is the pair (device, file index) that the platform reports, read as exact unsigned 64-bit values
  (Node: `bigint: true`). On Windows it is the volume serial number and the 64-bit file index; hard links and case
  variants of one file report the same identity (measured). **Two identities are equal only when both are available and
  their devices and file indices are equal.** An unavailable identity is never equal to any identity, including another
  unavailable one, so it fails every comparison that requires equality (S5, S8, T6, T8, AX-5, AX-7, FB-2, FB-3); and it
  never satisfies a comparison that requires inequality (AX-13 d), which therefore fails closed. Unknown identity never
  silently bypasses a required identity comparison.
- **ID-2** Required identities. An identity is unavailable when the platform reports a file index of 0 or reports none.
  Verification refuses rather than proceeds with uncertain identity (I-27): an unavailable identity of the scope root, of
  a command input (the manifest, a sums file, the vector file, the FINGERPRINT target), or of any entry recorded by
  enumeration, directories included, refuses the run (INPUT_IDENTITY_UNAVAILABLE for command inputs and the root,
  IDENTITY_UNAVAILABLE for scope entries; for a FINGERPRINT target the status is REFUSED with reason
  IDENTITY_UNAVAILABLE). A handle that reports an unavailable identity where enumeration recorded one fails S5 or T6
  (CHANGED_DURING_VERIFICATION, REPLACED). Rationale: without identity, neither aliasing (ID-3, ID-4) nor substitution
  between enumeration and open (S5) can be ruled out.
- **ID-3** Aliasing among declared files. When two declared paths have equal enumeration identities, the later one in
  `files` order carries ALIASED_PHYSICAL_FILE with reason DECLARED_PATH (DEFINITIVE). Enumeration identities are used, so
  aliasing is detected even when one of the files is never opened.
- **ID-4** Aliasing with exclusions. When a declared path has an enumeration identity equal to that of a declared
  exclusion (the self file or a sidecar), the declared path carries ALIASED_PHYSICAL_FILE with reason EXCLUDED_PATH
  (DEFINITIVE). An exclusion declares that its path carries no verified content; a physical file that is both verified
  and excluded contradicts that declaration.
- **ID-5** Aliasing with extra entries. An undeclared entry with the identity of a declared file is already an
  EXTRA_FILE (DEFINITIVE); the declared file carries HARD_LINK_PRESENT when its link count is above 1 (ID-6). No further
  finding is added.
- **ID-6** Hard links. A declared file or FINGERPRINT target whose handle passed the handle check (S5, T6) and reports a
  link count above 1 carries HARD_LINK_PRESENT (NOTICE): its content can change through a name outside the scope.
- **ID-7** Width. The identity is the 64-bit value the platform API returns. On file systems whose native file
  identifiers are wider (for example 128-bit identifiers), two files could in principle report the same 64-bit value.
  WWIP cannot detect this; it is disclosed here and in PL-1.
- **ID-8** Change detection. The observations are exactly: the identity, size, modification time and change time from
  the handle before reading (S5) and after reading (S8), each time compared as the integer nanoseconds the platform
  reports; the number of bytes read against the size (S7); and an `lstat` of the entry path after reading (S8); for the
  scope root, its real path and identity (FB-3). A change that preserves every observation within the platform's
  timestamp granularity is not detected. On Windows a process with the user's privileges can also set the change time,
  so a concurrent modifier can hide a change there; that is out of scope (TM-2).
- **ID-9** Not race-free. Between enumeration, open and read, a path component can be replaced. WWIP detects the
  replacements and modifications it can observe and reports CHANGED_DURING_VERIFICATION or SCOPE_ROOT_CHANGED; the result
  describes the bytes read through the opened handle (limitation NOT_RACE_FREE). A process running with the verifying
  user's privileges that modifies the scope during verification is outside the threat model, consistent with this
  repository's `SECURITY.md`; WWIP reduces and discloses what such a process can do and does not prevent it.
- **ID-10** No native code. Node exposes no handle-relative operations (no `openat` and no directory handles), so every
  operation is by path, with identity re-checks for detection (ID-8). No native module, no new dependency and no
  platform-specific cryptographic implementation is introduced to change this.
- **ID-11** Reparse points other than links, and remote content. Node reports symbolic links and junctions as links
  (measured). Other Windows reparse points (for example cloud-file placeholders and deduplicated files) are reported as
  regular files or directories, and WWIP cannot distinguish them; reading such a file can make the operating system
  fetch its content from a remote service. A scope on a network file system is read through the system's network
  client. Both are outside the verifier's control and are disclosed (TM-3); they have not been measured.

### 11.6 Platform behaviour and limitations

- **PL-1** "Measured" means measured on Windows 11 with Node 24.16. macOS is not in this repository's CI and is
  untested.

  | Behaviour | Linux | Windows | macOS (untested) | WWIP response |
  | --- | --- | --- | --- | --- |
  | no-follow open of the final component | `O_NOFOLLOW` | absent (measured) | `O_NOFOLLOW` | Windows: detection only (S5, AX-5) |
  | non-blocking open | `O_NONBLOCK` | absent (measured) | `O_NONBLOCK` | FIFOs are never read |
  | links in listings and `lstat` | symbolic links | symbolic links and junctions reported as links (measured) | symbolic links | never traversed (FB-4) |
  | other reparse points | -- | not distinguishable through Node (not measured) | -- | disclosed (ID-11) |
  | name representation | raw bytes | WTF-8 of UTF-16 with buffer-encoded names (measured) | raw bytes | NP-1 |
  | unrepresentable names | invalid UTF-8 bytes | unpaired surrogates; text mode collapses them (measured) | invalid UTF-8 bytes | NP-1, NP-3 |
  | case | usually sensitive | insensitive (measured) | insensitive by default | NP-6 |
  | normalization | none | none: NFC and NFD names are distinct files (measured) | normalization-insensitive or normalizing, by file system | NP-5 |
  | trailing dots and spaces, reserved names | ordinary names | storable through namespaced paths; Node reaches them distinctly (measured) | ordinary names | NP-7 |
  | short (8.3) names | -- | resolve on open, never listed (measured) | -- | never matched (NP-7) |
  | identity | device and inode | volume serial and 64-bit file index; hard links and case variants share it (measured) | device and inode | ID-1, ID-7 |
  | timestamp granularity | file-system dependent, often nanoseconds | 100 ns on NTFS; 2 s on FAT | file-system dependent | ID-8 |
  | change time settable by the user | no | yes | no | ID-8 |
  | command-line arguments | bytes, decoded by the runtime | unpaired surrogates and U+FFFD arrive as one U+FFFD (measured) | bytes | NP-8 |
  | handle-relative operations in Node | not exposed | not exposed | not exposed | ID-10 |

## 12. Verification lifecycle, counts and completeness

- **LC-1** Stages. A run passes through these stages in order. A stage starts only when the previous one ended without
  stopping the run (LC-2).

  | Stage | Work | File-system access |
  | --- | --- | --- |
  | ARGUMENTS | parse and check the command line (section 16.1, checks 1 to 7) | none |
  | OUTPUT_PREFLIGHT | the receipt path checks that need no input (AX-13 a to c) | `lstat` of the receipt path and its parent |
  | ACQUISITION | the inputs, in the order of AX-10, each through the auxiliary-read procedure and its admission classes; for `check` also the scope root (FB-1, FB-2) and the receipt inside-scope test (AX-13 d) | inputs only |
  | COMPARISON | `check` with an admitted expectation: compare the manifest identity (EP-6) | none |
  | PRECHECK | `check`: total declared bytes (refusal) and each entry's declared size (S1) | none |
  | ENUMERATION | `check`: the canonical traversal of the scope (FB-4 to FB-7) and the first root-stability check (FB-3) | the scope's directories and entries (`lstat`, directory listing) |
  | EVALUATION | `check`: the declared exclusions (AX-11, AX-12), then each declared file in `files` order (LC-4), then the second root-stability check; `fingerprint`: the target (FP-2); `vectors`: each vector in file order | declared files, the self file, the target |
  | CLASSIFICATION | `check`, only when EVALUATION started: extra entries, empty and unreadable directories, aliasing (ID-3 to ID-5), computed from the enumeration records | none |
  | ASSEMBLY | build the result (section 15.1), derive the outcome, scope and `complete` (LC-6, LC-7) and the assurance statements (AS-4) | none |
  | RECEIPT | when requested and eligible (RE-2): build, serialize and write the receipt (RE-4) | the receipt file only |
  | EMIT | write the result (OC-1) | standard output |

  **Entry into EVALUATION** is the authoritative boundary for content evaluation. For `check`, EVALUATION starts when
  ENUMERATION has completed and the first root-stability check has passed. For `fingerprint`, it starts when every input
  before the target in AX-10 order has been acquired and admitted. For `vectors`, it starts when the vector file has been
  admitted. A run in which EVALUATION never started evaluated no payload content, and its result says so (LC-3, LC-7,
  AS-4); a run in which EVALUATION started accounts for every declared file and exclusion.
- **LC-2** Stopping. A check that produces a finding of severity INPUT_UNAVAILABLE or REFUSAL stops the run at that
  check: no later check of its stage and no later stage before ASSEMBLY is performed. EXPECTATION_MISMATCH in COMPARISON
  (EP-6) and SCOPE_ROOT_CHANGED at the first root-stability check (FB-3) stop the run in the same way. An interruption
  stops the run as LC-5 states. A usage error stops the run with exit 64 and no result; an internal error stops it with
  exit 70 and no result (section 16).
- **LC-3** Accounting. When EVALUATION has not started: the scope is NOT_EVALUATED; `coverage.counts`,
  `coverage.exclusions` and `files` are null; `complete` is false; CLASSIFICATION is not performed; and no output
  implies that payload content was evaluated. When EVALUATION has started, whether it then completed, was interrupted
  or was followed by a changed root: every declared file has exactly one primary status; every declared exclusion has
  exactly one exclusion status; every enumerated entry that is neither declared, nor a declared exclusion, nor a
  directory on the root's device is reported as an extra entry; and the completed enumeration records are classified.
  A check that was not performed is never reported as passed: its `content` and `compatibility` dimensions are
  NOT_EVALUATED, and its file carries the status of the step that decided it, or NOT_CHECKED. No declared file,
  exclusion or extra entry is omitted from a result in which EVALUATION started.
- **LC-4** Per-file steps. Each declared file passes steps S1 to S9 in order; the first step that fails decides its
  primary status and reason, and the steps after it are not performed.

  | Step | Check | Decides on failure |
  | --- | --- | --- |
  | S1 | declared `bytes` is at most the file limit (PRECHECK; no file-system access) | REFUSED_BY_LIMIT, reason DECLARED_SIZE |
  | S2 | walking from the root, every proper prefix of the declared path was enumerated as a directory on the root's device, and the declared path's exact bytes are an enumerated name in its parent | NOT_REGULAR_FILE, reason PATH_COMPONENT (a prefix is a link, a file, another entry or on another device); MISSING (a prefix or the entry is not recorded, and every directory walked has a complete listing); UNREADABLE, reason DIRECTORY_UNREADABLE (a prefix or the entry is not recorded, and a directory walked has an incomplete listing) |
  | S3 | the entry's enumeration type is a regular file on the root's device | NOT_REGULAR_FILE, reason DIRECTORY, LINK, OTHER or DEVICE_BOUNDARY |
  | S4 | open read-only through the entry's path bytes (POSIX: `O_NOFOLLOW` and `O_NONBLOCK`) | UNREADABLE, reason PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT or VANISHED; CHANGED_DURING_VERIFICATION, reason REPLACED (POSIX: the final component became a link) |
  | S5 | the handle is a regular file whose identity equals the enumeration identity (ID-1) | CHANGED_DURING_VERIFICATION, reason REPLACED |
  | S6 | the handle's size equals the declared `bytes` | SIZE_MISMATCH (no content is read) |
  | S7 | read through the handle in chunks of at most `hashChunkBytes` until end of file, but never more than declared `bytes` + 1, computing SHA-512 and, when `sha256` is declared, SHA-256 in the same pass | CHANGED_DURING_VERIFICATION, reason BYTES_READ (bytes read differ from the declared size); UNREADABLE, reason IO (a read error) |
  | S8 | after reading: the handle's identity, size, modification time and change time equal those observed at S5, and an `lstat` of the entry path (no follow) reports an identity equal to the enumeration identity | CHANGED_DURING_VERIFICATION, reason MODIFIED (handle attributes changed) or REPLACED (the path reports another identity) |
  | S9 | S9a: SHA-512 equals `sha512`; S9b, only when `sha256` is declared: SHA-256 equals `sha256` | CONTENT_MISMATCH (S9a); COMPATIBILITY_DIGEST_MISMATCH (S9b) |
  | -- | all steps passed | MATCHED |

  When S2 walks a prefix, it checks, at each level, first whether the next component is recorded in the current
  directory: if it is recorded but is not a directory on the root's device, the result is PATH_COMPONENT; if it is not
  recorded, the result is MISSING when the current directory's listing is complete and DIRECTORY_UNREADABLE when it is
  not. A definitive MISSING is therefore never reported for a name that an incomplete listing could have hidden.

  The handle is closed after S8, or at the step that failed. **NOT_CHECKED** is the status of a declared file whose
  checks did not complete before an interruption: either they were not attempted, or they were abandoned when the
  interruption arrived, in which case any bytes they had read are discarded. NOT_CHECKED never states whether bytes
  were read.

  Check dimensions in each `files` entry. `content` is MATCHED or MISMATCHED when S9a was performed, otherwise
  NOT_EVALUATED. `compatibility` is NOT_DECLARED when the entry declares no `sha256`; otherwise MATCHED or MISMATCHED
  when S9b was performed, otherwise NOT_EVALUATED.
- **LC-5** Interruption. The verifier handles the platform's interrupt and termination requests (POSIX: SIGINT,
  SIGTERM and SIGHUP; Windows: the interrupt and break requests the runtime delivers).
  (a) A request received before EVALUATION has completed interrupts the run: the verifier starts no further file-system
  operation other than closing open handles, and performs ASSEMBLY with the run finding ABORTED (severity
  INTERRUPTION). If EVALUATION had not started, the result accounts as LC-3 states for that case (scope NOT_EVALUATED;
  counts, exclusions and files null; no CLASSIFICATION). If EVALUATION had started, every declared file whose checks
  had not completed is NOT_CHECKED, every exclusion not yet decided is counted in `notChecked` of the exclusion counts,
  and CLASSIFICATION is performed from the completed enumeration records, because it needs no file-system access. No
  receipt is written (RE-2). The complete result is written as OC-1 states, and the exit code is 130.
  (b) A request received after EVALUATION has completed is deferred until EMIT has finished; the run then exits with its
  own code, and its outputs are complete. The remaining work is bounded: CLASSIFICATION and ASSEMBLY are pure, and the
  receipt and the result are small.
  (c) A second request received while a first is being handled or deferred ends the process at once with exit 130. Its
  standard output may then be incomplete and MUST NOT be used. The receipt step of RE-4 is one synchronous task that a
  handled request cannot divide: a request takes effect before the step began (no receipt file was created) or after it
  ended (the receipt is complete, or the step's residual is as RE-4 reports it). Handling a request performs no
  file-system operation. A request that arrives during the bounded receipt step waits for the step to end; a file system
  that never returns keeps the process waiting until it is ended as (d) describes.
  (d) Termination that the process cannot handle (an uncatchable signal, a crash, an operating-system failure, power
  loss) produces no result and carries no guarantee; if it interrupts the receipt step, a partial or empty file may
  remain (RE-8).
- **LC-6** Outcome. Severities rank INTERRUPTION, INPUT_UNAVAILABLE, REFUSAL, INVALIDATING, DEFINITIVE, INDETERMINATE,
  NOTICE, from highest to lowest. The outcome is determined by the highest-ranked severity among the result's findings:
  INTERRUPTION gives INTERRUPTED; INPUT_UNAVAILABLE gives NO_INPUT; REFUSAL gives REFUSED; INVALIDATING gives
  INDETERMINATE; DEFINITIVE gives NEGATIVE; INDETERMINATE gives INDETERMINATE. With no finding above NOTICE, the outcome
  is SUCCESS. This single rule applies to every command, because every condition that affects the outcome is a finding
  (section 15.4), including expectation mismatches. A definitive difference therefore outranks an incomplete check, and
  the incomplete coverage stays in the result (LC-7, EX-4 row X06); only a run-invalidating observation
  (SCOPE_ROOT_CHANGED) outranks a definitive difference.
- **LC-7** Scope and completeness (`check`). `coverage.scope` is NOT_EVALUATED when EVALUATION never started; PARTIAL
  when EVALUATION started and a finding of severity INDETERMINATE, INVALIDATING or INTERRUPTION is present; FULL
  otherwise. `complete` is true if and only if the scope is FULL and the outcome is SUCCESS; it is false whenever the
  scope is NOT_EVALUATED or PARTIAL. Under this definition `matched` equals `declared`, and `aliased`, `extraFiles` and
  `extraNonRegular` are zero, whenever `complete` is true.
- **CT-1** `coverage.counts` and `coverage.exclusions` are null exactly when the scope is NOT_EVALUATED. Otherwise they
  are objects whose members are decimal strings (DecU64), with exactly the members of CT-2 to CT-4.
- **CT-2** Declared-file counts: `declared`, and one count per primary status: `matched`, `contentMismatch`,
  `compatibilityMismatch`, `sizeMismatch`, `missing`, `notRegular`, `unreadable`, `refusedByLimit`,
  `changedDuringVerification`, `notChecked`. Invariant: `declared` equals the sum of the ten.
- **CT-3** Exclusion counts (`coverage.exclusions`): `declared` (1 when `selfPath` is declared, plus the number of
  `sidecarPaths`), `present` (EXCLUDED_SELF and EXCLUDED_SIDECAR), `absent` (SELF_PATH_ABSENT and SIDECAR_ABSENT),
  `notRegular` (EXCLUDED_PATH_NOT_REGULAR), `contentDiffers` (SELF_PATH_CONTENT_DIFFERS), `unreadable`
  (EXCLUDED_PATH_UNREADABLE) and `notChecked`. Invariant: `declared` equals the sum of the other six.
- **CT-4** Scope-entry counts (members of `coverage.counts`): `extraFiles`, `extraNonRegular`, `emptyDirectories`,
  `unreadableDirectories`, `aliased` and `hardLinked`, each equal to the number of findings with code EXTRA_FILE,
  EXTRA_NON_REGULAR, EMPTY_DIRECTORY, SCOPE_DIRECTORY_UNREADABLE, ALIASED_PHYSICAL_FILE and HARD_LINK_PRESENT.
- **CT-5** Every count equals the number of statuses or findings it names in the same result; no count is taken from any
  other source.
- **CT-6** Sizes and counts are compared and summed exactly, with no overflow, wrap-around or saturation (the total of
  declared sizes can exceed 2^64).

CLASSIFICATION, in detail: the root, and every recorded directory on the root's device, whose listing failed or was
incomplete gives SCOPE_DIRECTORY_UNREADABLE (INDETERMINATE) with its reason, at its PathRef (the root's relative path is
empty, so its PathRef is `~hex:`; a root that cannot be listed at all stops the run instead, FB-1); every recorded
directory on the root's device whose listing was complete and empty gives EMPTY_DIRECTORY (the root is not an entry
and never gives it); every recorded entry that is not a declared path, not a declared exclusion and not a directory on
the root's device gives EXTRA_FILE (a regular file on the root's device) or EXTRA_NON_REGULAR (reason LINK, OTHER or
DEVICE_BOUNDARY); aliasing follows ID-3 and ID-4; HARD_LINK_PRESENT follows ID-6 from the observations of EVALUATION.

## 13. Expectations

- **EP-1** Sources. `fingerprint` accepts `--expect-sha512 <hex>` (source ARGUMENT) or `--expect-sums <file>` (source
  SUMS_FILE). `check` accepts `--expect-manifest <hex>` (ARGUMENT) or `--expect-sums <file>` (SUMS_FILE). Without either,
  the source is NONE and the comparison is NOT_COMPARED. Two sources in one invocation are CONFLICTING_OPTIONS; an
  expectation option of the other command is UNKNOWN_OPTION (both exit 64).
- **EP-2** Meaning. The operation fixes the meaning (A-3): for FINGERPRINT, the L0 SHA-512 of the target; for
  CHECK_MANIFEST, the L1 identity of the manifest. A value is never interpreted as anything else.
- **EP-3** An ARGUMENT value is admitted (class E3, role EXPECTATION_ARGUMENT, at its place in AX-10) only if it is
  exactly 128 characters from `0123456789abcdef`. Otherwise the finding is EXPECTATION_MALFORMED with reason
  DIGEST_LENGTH (the length is not 128) or, when the length is 128, DIGEST_CHARACTER. The value is never trimmed,
  case-converted or tried as another algorithm. Lengths here and in EP-4 count Unicode scalar values.
- **EP-4** A SUMS_FILE is acquired by AX (role EXPECTATION_FILE, limit `expectationFileBytes`), decoded by TU-1 steps 2
  and 3, and admitted only if its text is exactly one line of the form `digest SP SP name LF` or
  `digest SP "*" name LF`, where `digest` is 128 characters from `0123456789abcdef` and `name` is one or more characters
  from U+0020 to U+007E. Otherwise the finding is EXPECTATION_MALFORMED with the first failing reason in this order:
  LINE_COUNT (the text does not contain exactly one LF, as its last character), CARRIAGE_RETURN (the text contains a
  CR), ESCAPED_NAME (the line begins with a backslash, the GNU marker of an escaped name), DIGEST_LENGTH (the characters
  before the first space, or the whole line without its LF when it has no space, are not 128), DIGEST_CHARACTER,
  SEPARATOR (the two characters after the digest are neither two spaces nor a space and an asterisk), NAME_EMPTY,
  NAME_CHARACTER. The two separators mean the same thing: WWIP applies no text-mode conversion.
- **EP-5** Name check (class E4). The last component of `name` (the characters after its last "/", or all of it) MUST
  be byte-equal to the last component of the path argument of the target (FINGERPRINT) or of the manifest
  (CHECK_MANIFEST), where the argument's components are separated by "/" and, on Windows, also by "\". Otherwise the
  finding is EXPECTATION_NAME_MISMATCH.
- **EP-6** Comparison. CHECK_MANIFEST compares in stage COMPARISON, immediately after the manifest and the expectation
  are admitted. A mismatch gives the finding EXPECTATION_MISMATCH (severity DEFINITIVE, role MANIFEST) and stops the run:
  the scope is not evaluated (scope NOT_EVALUATED, outcome NEGATIVE, exit 1). FINGERPRINT compares at step T9 of the
  target (FP-2), after its stability check; a mismatch gives EXPECTATION_MISMATCH (DEFINITIVE, role TARGET). A match
  gives no finding. `expectation.comparison` is MATCH, MISMATCH, or NOT_COMPARED when no comparison was made.
- **EP-7** Limitations. EXPECTATION_SOURCE_NOT_AUTHENTICATED is attached if and only if the source is not NONE;
  NO_EXTERNAL_COMMITMENT is attached if and only if the source is NONE (section 15.4).
- **EP-8** No expected value appears in any output: not in a result, a receipt or a diagnostic. A result records only the
  source, the comparison and any admission error.
- **EP-9** A sums file inside the scope is subject to D-6: unless it is a declared sidecar, it is an extra entry.
- **EP-10** Admission and comparison are kept apart. Expectation admission (classes E0 to E4) can only fail with an
  admission error, reported once in `expectation.error` (`class`, `code`, `reason`) and once as a finding with role
  EXPECTATION_FILE or EXPECTATION_ARGUMENT; the comparison is then NOT_COMPARED. Comparison can only give MATCH or
  MISMATCH, reported in `expectation.comparison` and, for MISMATCH, as the finding EXPECTATION_MISMATCH. A comparison
  result is never an admission error: an admitted manifest whose identity differs from the expected value keeps
  admission ADMITTED, keeps its identity, and has `manifest.error` null; an admitted expectation keeps
  `expectation.error` null whatever the comparison gives.

Expectation admission classes, in check order:

| Class | Applies to | Codes, in check order |
| --- | --- | --- |
| E0 | SUMS_FILE (role EXPECTATION_FILE) | the C0 codes, in the order of section 9.2 steps 1 to 4 and 6 to 9 |
| E1 | SUMS_FILE | EXPECTATION_TOO_LARGE (section 9.2 step 5 with `expectationFileBytes`) |
| E2 | SUMS_FILE | BOM_NOT_ALLOWED; INVALID_UTF8 |
| E3 | SUMS_FILE; ARGUMENT (role EXPECTATION_ARGUMENT, reasons DIGEST_LENGTH and DIGEST_CHARACTER only) | EXPECTATION_MALFORMED, with the first reason of EP-3 or EP-4 |
| E4 | SUMS_FILE | EXPECTATION_NAME_MISMATCH |

## 14. The fingerprint operation

- **FP-1** The target is the path named on the command line. Its final component is never followed.
- **FP-2** Steps, in order; the first failing step decides.

  | Step | Check | Status and finding on failure |
  | --- | --- | --- |
  | T1 | `lstat` (no follow) succeeds | MISSING with INPUT_NOT_FOUND (no such entry); UNREADABLE with INPUT_UNREADABLE (any other error; reason PERMISSION, BUSY, IO or PLATFORM_PATH_LIMIT) |
  | T2 | the entry is not a link | REFUSED, reason LINK, with INPUT_IS_LINK |
  | T3 | the entry is a regular file | REFUSED, reason DIRECTORY or OTHER, with INPUT_WRONG_TYPE |
  | T4 | the identity is available (ID-2) | REFUSED, reason IDENTITY_UNAVAILABLE, with INPUT_IDENTITY_UNAVAILABLE |
  | T5 | the size is at most the file limit | REFUSED, reason LIMIT, with TARGET_TOO_LARGE; no byte is read |
  | T6 | open and handle check, as S4 and S5, with the T1 identity; the size the open handle reports is at most the file limit | UNREADABLE with INPUT_UNREADABLE (S4 reasons); CHANGED_DURING_VERIFICATION, reason REPLACED; CHANGED_DURING_VERIFICATION, reason MODIFIED, when the handle reports more than the file limit (the target grew after T5; no byte is read) |
  | T7 | read as S7, with the handle's size (at most the file limit, T6) in place of the declared size, so at most the file limit plus the one sentinel byte is read | CHANGED_DURING_VERIFICATION, reason BYTES_READ; UNREADABLE with INPUT_UNREADABLE (IO) |
  | T8 | stability, as S8 | CHANGED_DURING_VERIFICATION, reason MODIFIED or REPLACED |
  | T9 | compare with the expectation, when one was supplied (EP-6) | MISMATCH with EXPECTATION_MISMATCH |
  | -- | all passed | MATCH, or NOT_COMPARED without an expectation |

  All findings of T1 to T8 carry role TARGET. A target whose handle passed T6 and reports a link count above 1 carries
  HARD_LINK_PRESENT (NOTICE, role TARGET). The status is NOT_EVALUATED when EVALUATION never started (an earlier input
  stopped the run, or an interruption arrived before it); it is NOT_CHECKED when an interruption arrived after
  EVALUATION started and before the status was decided (LC-4 defines NOT_CHECKED).
- **FP-3** Status to outcome, through LC-6: MATCH and NOT_COMPARED give SUCCESS; MISMATCH gives NEGATIVE; MISSING and
  UNREADABLE give NO_INPUT; REFUSED gives REFUSED; CHANGED_DURING_VERIFICATION gives INDETERMINATE; NOT_CHECKED gives
  INTERRUPTED; NOT_EVALUATED takes the outcome of the finding that stopped the run (INTERRUPTED when it was an
  interruption).
- **FP-4** `fingerprint.descriptor` is the L0 descriptor exactly when the status is MATCH, MISMATCH or NOT_COMPARED, and
  null otherwise.

## 15. Outputs

All members are required unless a cell says otherwise. Every object is closed. No member is a JSON number. No schema has
a member that states an experimental, pre-release, audit, certification or maturity status (I-26); that status is
stated only in implementation and distribution metadata: this document's status line, the package README, and the
command-line help and version text.

### 15.1 Verification result 0.1

| Member | Value |
| --- | --- |
| `type` | `"walletwall.integrity.verification-result"` |
| `resultVersion` | `"0.1"` |
| `profileVersion` | `"0.1"` |
| `operation` | `"FINGERPRINT"` or `"CHECK_MANIFEST"` |
| `outcome` | SUCCESS, NEGATIVE, INDETERMINATE, REFUSED, NO_INPUT or INTERRUPTED (LC-6) |
| `verifier` | `{ "name": Id, "version": VersionText, "reportedBuild": Descriptor or null }` |
| `limits` | the 15 members of the LM-1 table, as DecU64 strings |
| `manifest` | CHECK_MANIFEST: `{ "admission": "ADMITTED", "REFUSED" or "NOT_READ", "error": null or { "class", "code", "reason", "pointer" }, "identity": L1 Descriptor or null }`; FINGERPRINT: null |
| `expectation` | `{ "source": "NONE", "ARGUMENT" or "SUMS_FILE", "comparison": "MATCH", "MISMATCH" or "NOT_COMPARED", "error": null or { "class", "code", "reason" } }` |
| `fingerprint` | FINGERPRINT: `{ "status": FingerprintStatus, "reason": Reason or null, "descriptor": L0 Descriptor or null }`; CHECK_MANIFEST: null |
| `coverage` | CHECK_MANIFEST: `{ "scope": "NOT_EVALUATED", "PARTIAL" or "FULL", "complete": true or false, "counts": Counts or null, "exclusions": ExclusionCounts or null }`; FINGERPRINT: null |
| `files` | CHECK_MANIFEST with scope other than NOT_EVALUATED: an array of `{ "path": RelPath, "status": PrimaryStatus, "reason": Reason or null, "content": "MATCHED", "MISMATCHED" or "NOT_EVALUATED", "compatibility": "MATCHED", "MISMATCHED", "NOT_EVALUATED" or "NOT_DECLARED" }` in `files` order; otherwise null |
| `findings` | an array of `{ "code": FindingCode, "severity": Severity, "path": RelPath, PathRef or null, "reason": Reason or null, "role": Role or null }` (OS-3 order) |
| `authenticity` | `"NOT_ESTABLISHED"` |
| `assurance` | `{ "case": AssuranceCase, "establishes": [ statement identifiers ], "doesNotEstablish": [ statement identifiers ] }` (section 15.5) |
| `limitations` | an array of limitation codes (section 15.4) |
| `receipt` | `{ "status": "NOT_REQUESTED", "NOT_ELIGIBLE", "WRITTEN" or "FAILED", "identity": L1 Descriptor or null }` (RE-3, RE-4) |

Sub-objects: `Descriptor` is `{ "digestAlgorithm": "SHA-512", "canonicalization": "NONE" or "RFC8785", "domain": null or a
registry tag, "digest": Hex512 }` (sections 7 and 8). `Counts` has the members `declared`, `matched`, `contentMismatch`,
`compatibilityMismatch`, `sizeMismatch`, `missing`, `notRegular`, `unreadable`, `refusedByLimit`,
`changedDuringVerification`, `notChecked`, `extraFiles`, `extraNonRegular`, `emptyDirectories`,
`unreadableDirectories`, `aliased`, `hardLinked` (CT-2, CT-4). `ExclusionCounts` has `declared`, `present`, `absent`,
`notRegular`, `contentDiffers`, `unreadable`, `notChecked` (CT-3). All are DecU64 strings.

**Consistency predicates.** In every result:

1. `manifest` and `coverage` are non-null exactly for CHECK_MANIFEST; `fingerprint` is non-null exactly for FINGERPRINT.
2. `manifest.identity` is non-null exactly when `manifest.admission` is ADMITTED. `manifest.error` is non-null exactly
   when `manifest.admission` is REFUSED; then exactly one finding has role MANIFEST and a code of the manifest admission
   sequence (section 9.2), with the same code and reason, and the error's class is that code's class. With admission
   NOT_READ, both are null.
3. `expectation.error` is non-null exactly when one finding has role EXPECTATION_FILE or EXPECTATION_ARGUMENT, with the
   same code and reason; then `expectation.source` is not NONE and `expectation.comparison` is NOT_COMPARED.
4. `expectation.comparison` is MISMATCH exactly when a finding EXPECTATION_MISMATCH is present; then
   `expectation.error` is null and, for CHECK_MANIFEST, `manifest.admission` is ADMITTED. EXPECTATION_MISMATCH is a
   comparison finding: it is never `manifest.error` or `expectation.error` (EP-10).
5. `expectation.source` NONE implies comparison NOT_COMPARED and error null.
6. `coverage.counts`, `coverage.exclusions` and `files` are null exactly when `coverage.scope` is NOT_EVALUATED;
   `complete` is true exactly when the scope is FULL and the outcome is SUCCESS.
7. `fingerprint.descriptor` is non-null exactly when `fingerprint.status` is MATCH, MISMATCH or NOT_COMPARED.
8. `receipt.identity` is non-null exactly when `receipt.status` is WRITTEN.

### 15.2 Receipt 0.1

| Member | Value |
| --- | --- |
| `type` | `"walletwall.integrity.verification-receipt"` |
| `receiptVersion` | `"0.1"` |
| `profileVersion` | `"0.1"` |
| `operation`, `outcome`, `verifier`, `limits`, `coverage`, `authenticity` | as in the result |
| `assurance` | selected by AS-4 for the receipt itself (AS-8) |
| `expectation` | `{ "source", "comparison" }` as in the result (eligible runs have no expectation error) |
| `limitations` | as in the result, plus TIME_NOT_AUTHENTICATED when `checkedAt` is not "OMITTED" |
| `subject` | `{ "kind": "FILE" or "MANIFEST", "identity": Descriptor }` (the L0 descriptor of the target, or the L1 identity of the manifest) |
| `files` | `"OMITTED"` (default), or the result's `files` with `--receipt-files` (`check` only) |
| `checkedAt` | `"OMITTED"` (default), or `{ "value": UtcSeconds, "source": "DEVICE_CLOCK_UNAUTHENTICATED" }` with `--receipt-time` |
| `statement` | "This receipt is an unsigned report by the software named in it, made on the device that ran it. It is not an independent certification." |

A receipt's **identity** is its L1 digest under the tag `walletwall.integrity/0.1/verification-receipt` (section 8).

- **RE-1** A receipt is built only when the command line requests one (`--receipt <path>`).
- **RE-2** Eligibility. A run is eligible for a receipt if and only if its outcome is SUCCESS, NEGATIVE or
  INDETERMINATE and a subject identity exists: for FINGERPRINT, a digest was computed (status MATCH, MISMATCH or
  NOT_COMPARED); for CHECK_MANIFEST, the manifest was admitted. Runs with outcome REFUSED, NO_INPUT or INTERRUPTED, and
  FINGERPRINT runs without a digest, are not eligible.
- **RE-3** When a receipt was requested and the run is not eligible, no file is created, `receipt` in the result is
  `{ "status": "NOT_ELIGIBLE", "identity": null }`, and the exit code is not affected.
- **RE-4** Writing. When the run is eligible, the receipt is built from the assembled result and serialized completely
  before its file is created. The receipt step then runs as one synchronous task on one descriptor (LC-5 c): the file is
  created exclusively at the named path (never overwriting or following an existing entry; POSIX mode 0600), written in
  full, synchronized with the platform's file-synchronization call, and closed. On success `receipt` is
  `{ "status": "WRITTEN", "identity": <the receipt's L1 descriptor> }`; without a request it is
  `{ "status": "NOT_REQUESTED", "identity": null }`. Otherwise `receipt` is `{ "status": "FAILED", "identity": null }`,
  the exit code is 73 (EX-2), and the diagnostic RECEIPT_WRITE_FAILED names the outcome and one residual:
  (a) NONE: exclusive creation failed and nothing was created.
  (b) INVALIDATED: writing or synchronizing failed after creation; while its descriptor was still open, the created file
  was truncated to zero bytes through that descriptor, synchronized where the platform allowed, and closed.
  (c) NOT_INVALIDATED: that truncation failed, so the file may hold part of the receipt. The distinct diagnostic
  RECEIPT_CLEANUP_FAILED is also written.
  (d) UNCERTAIN: closing failed after the write and the synchronization succeeded. Completion is uncertain, so the
  status is FAILED, never WRITTEN; the descriptor is no longer trusted, so the file is not truncated and may hold the
  complete receipt text. RECEIPT_CLEANUP_FAILED is also written.
  The verifier never reopens, renames or deletes a receipt path, and acts on no file-system object other than the one
  its exclusive creation returned. A completed receipt (closed after a successful write and synchronization) is never
  truncated. Invalidation exists so that no incomplete receipt looks valid (RE-10), not so that no file remains.
- **RE-5** A receipt never contains the result's `receipt` member or its `findings`. Opting in adds `files` and
  `checkedAt` only. Even with every default, a receipt identifies which manifest or file was checked (its subject
  identity), the verifier's name and version, and the coverage counts; a receipt for a single file always contains that
  file's fingerprint. Receipts are never transmitted by a verifier; sharing one is the user's act.
- **RE-6** Two eligible runs with identical inputs, file contents, limits and platform observations give byte-identical
  receipts, unless `checkedAt` was requested. `verifier.reportedBuild` is a self-reported descriptor that a release
  process may embed as a constant; it is not measured at run time, a modified verifier can report any value, and it
  exists only to correlate a result with a published release (limitation SELF_REPORTED_BUILD). To check the program
  they run, users compare its files with published values using an independent tool such as `sha512sum`. No output
  claims runtime self-attestation.
- **RE-7** Rationale (informative): an interrupted run's content depends on when the interruption arrived, so its
  receipt would not describe a reproducible evaluation; a refused or no-input run evaluated nothing, so a receipt would
  have no subject.
- **RE-8** Residual files and durability. Only a result that reports receipt status WRITTEN identifies a receipt, and
  only a file that holds exactly that receipt (its JCS-WW text and one LF, whose L1 identity is the result's receipt
  identity) is that receipt (RE-10). A file left at a receipt path by a run that reported FAILED, by a run that ended
  with exit 130 or 70, or by a process that was terminated, crashed or lost power MUST NOT be treated as a receipt: it
  may be empty (invalidated), partial, or complete but never acknowledged. A zero-byte receipt file is invalid evidence.
  Invalidation is attempted, not guaranteed: it can fail (RECEIPT_CLEANUP_FAILED), and it cannot happen after process
  termination, an operating-system failure or power loss. WWIP makes no durability claim beyond what the platform's
  file-synchronization and close operations provide on the file system in use. A user may delete a residual file by
  hand once no result reporting WRITTEN names it; the verifier never deletes a file.
- **RE-9** A receipt is never an input. An existing receipt file may be declared in a manifest and hashed like any other
  payload content; WWIP 0.1 never reads, parses or interprets a file as a receipt (AX-1), and no command takes one.
- **RE-10** Consumer validation. A consumer accepts a receipt file only when it holds the receipt identity that a WRITTEN
  result reported (or that a party it trusts kept) and the file's bytes (a) are not empty, (b) decode as UTF-8 text and
  parse as JSON under the strict rules of section 3.1, with nesting at most 16, (c) form an object that conforms to the
  closed receipt schema of section 15.2, (d) are exactly that object's JCS-WW text followed by one LF, and (e) give that
  L1 identity under the receipt tag. A zero-byte file fails (a); a partial file fails (b) or a later step; a malformed,
  non-canonical or altered file fails (b), (c), (d) or (e). Every file that fails is invalid evidence.
- **RE-11** File-system trust assumptions for receipts. The receipt guarantees concern the file object that the
  verifier's exclusive creation returned: creation never follows or replaces an existing entry, and invalidation acts
  through that object's descriptor only, so a later substitution of the path, of a parent directory or of a link
  redirects no operation of the verifier. A hard link to the object shares it, so invalidation empties every name it
  has. The guarantees assume that no other principal, and no other process of the same user, writes to that object or
  rearranges the destination directory while the verifier runs: such a party can write into the file, rename or link
  it, or replace the path, and WWIP claims no protection against privileged or same-authority file-system
  modification. Consumers rely on RE-10, never on the state of a path. The outside-scope checks of AX-13 and D-7 rest
  on the same assumption.

### 15.3 Conformance run 0.1 and the vector file

The `vectors` command runs the conformance vectors shipped beside the verifier (`conformance/wwip-vectors-0.1.json`)
against the implementation and emits a conformance-run object.

| Member | Value |
| --- | --- |
| `type` | `"walletwall.integrity.conformance-run"` |
| `runVersion`, `profileVersion` | `"0.1"`, `"0.1"` |
| `outcome` | SUCCESS, NEGATIVE, REFUSED, NO_INPUT or INTERRUPTED |
| `verifier` | as in the result |
| `limits` | `{ "vectorFileBytes": "33554432", "vectorNestingDepth": "16", "hashChunkBytes": "1048576" }` |
| `vectorFile` | `{ "descriptor": L0 Descriptor or null }` (the L0 descriptor of the bytes read, once they were read in full) |
| `counts` | `{ "total", "passed", "failed", "notRun" }` as DecU64 strings, or null when EVALUATION never started |
| `failures` | the identifiers of the failed vectors, sorted by bytes (empty when none failed) |
| `findings` | input findings with role VECTOR_FILE, and ABORTED |
| `limitations` | NO_SIGNATURE, SELF_REPORTED_BUILD |

Accounting: `total` equals `passed` + `failed` + `notRun`. A vector is passed or failed only when its evaluation
completed; a vector whose evaluation did not complete before an interruption is counted in `notRun`, whether it was not
attempted or was abandoned. Outcome: INTERRUPTED with ABORTED; otherwise NO_INPUT or REFUSED from the input finding;
otherwise NEGATIVE when `failed` is not "0"; otherwise SUCCESS.

The vector file is acquired by AX (role VECTOR_FILE) and checked in this order:

| Class | Codes, in check order |
| --- | --- |
| V0 | the C0 codes with role VECTOR_FILE |
| V1 | VECTOR_FILE_TOO_LARGE (`vectorFileBytes`, 33,554,432) |
| V2 | VECTOR_FILE_PIN_MISMATCH: the SHA-512 of the bytes read differs from the value built into the verifier; checked before any decoding, so a file that fails the pin is never parsed |
| V3 | BOM_NOT_ALLOWED; INVALID_UTF8 |
| V4 | JSON_SYNTAX; DUPLICATE_MEMBER; NESTING_TOO_DEEP (nesting bound 16); LONE_SURROGATE |
| V5 | VECTOR_FILE_MALFORMED: the closed schema below is not met |

Vector file schema (closed at every level; every value is a string, except `reason` and `pointer`, which may be null;
`class` is an error class name and `code` a finding code of section 15.4, `reason` a reason of section 15.4; `Hex` is
lowercase hexadecimal of an even number of digits, possibly empty, holding exact bytes, so the file is ASCII-only; the
hex of an EXPECTATION_ARGUMENT input and of a SUMS_FILE `argument` decodes as UTF-8 by TU-1 steps 2 and 3, otherwise the
file is malformed):

```text
VectorFile = { "type": "walletwall.integrity.conformance-vectors", "vectorsVersion": "0.1",
               "profileVersion": "0.1", "vectors": [ Vector, ... ] }          ; at least one vector; ids unique
Vector     = L0 / JCS / MANIFEST / EXPECTATION_ARGUMENT / SUMS_FILE / PATHREF  ; each { "id": Id, "kind", "input", "expected" }
L0         : input { "hex": Hex, "repeat": DecU64 at least 1 }   expected { "digest": Hex512 }
             the bytes are hex repeated `repeat` times; digest = SHA-512 of them (section 7)
JCS        : input { "hex": Hex }   expected { "canonical": Hex } or { "refused": "NOT_JSON" or "NOT_JCS" }
             TU-1 steps 2 to 4 with nesting bound 16 (failure: NOT_JSON); a number or an unpaired surrogate:
             NOT_JCS; otherwise canonical = UTF-8 of JCS-WW(value)
MANIFEST   : input { "hex": Hex }   expected { "admission": "ADMITTED", "canonical": Hex, "identity": Hex512 }
             or { "admission": "REFUSED", "class", "code", "reason": string or null, "pointer": string or null }
             section 9.2 steps 10 to 19 over the bytes; identity = SHA-512(tag || 0x00 || canonical)
EXPECTATION_ARGUMENT : input { "hex": Hex }   expected { "admission": "ADMITTED" }
             or { "admission": "REFUSED", "class": "E3", "code": "EXPECTATION_MALFORMED", "reason" }
             the argument value is the UTF-8 text of hex (EP-3)
SUMS_FILE  : input { "hex": Hex, "argument": Hex, "platform": "POSIX" or "WINDOWS" }
             expected { "admission": "ADMITTED", "digest": Hex512 } or { "admission": "REFUSED", "class", "code", "reason": string or null }
             classes E2 to E4 over the bytes (EP-4, EP-5); argument is the UTF-8 path argument
PATHREF    : input { "hex": Hex }   expected { "pathRef": string }   (NP-3 over the relative path bytes)
```

### 15.4 Vocabularies (closed)

Every vocabulary here is closed: an implementation emits nothing outside it (CN-1). The order in which codes, reasons
and roles are listed is normative: results are sorted by it (OS-3).

**Findings**, in sort order. Scope RUN means `path` is null; ENTRY means `path` is a RelPath or PathRef.

| # | Code | Severity | Scope | Reasons | Roles | Counted in |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | ABORTED | INTERRUPTION | RUN | -- | -- | -- |
| 2 | INPUT_NOT_FOUND | INPUT_UNAVAILABLE | RUN | -- | SCOPE_ROOT, MANIFEST, EXPECTATION_FILE, TARGET, VECTOR_FILE | -- |
| 3 | INPUT_UNREADABLE | INPUT_UNAVAILABLE | RUN | PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT, VANISHED | SCOPE_ROOT, MANIFEST, EXPECTATION_FILE, TARGET, VECTOR_FILE | -- |
| 4 | INPUT_IS_LINK | REFUSAL | RUN | -- | SCOPE_ROOT, MANIFEST, EXPECTATION_FILE, TARGET, VECTOR_FILE | -- |
| 5 | INPUT_WRONG_TYPE | REFUSAL | RUN | NOT_A_DIRECTORY, DIRECTORY, OTHER | SCOPE_ROOT, MANIFEST, EXPECTATION_FILE, TARGET, VECTOR_FILE | -- |
| 6 | INPUT_IDENTITY_UNAVAILABLE | REFUSAL | RUN | -- | SCOPE_ROOT, MANIFEST, EXPECTATION_FILE, TARGET, VECTOR_FILE | -- |
| 7 | INPUT_CHANGED_DURING_READ | REFUSAL | RUN | -- | SCOPE_ROOT, MANIFEST, EXPECTATION_FILE, VECTOR_FILE | -- |
| 8 | MANIFEST_TOO_LARGE | REFUSAL | RUN | -- | MANIFEST | -- |
| 9 | EXPECTATION_TOO_LARGE | REFUSAL | RUN | -- | EXPECTATION_FILE | -- |
| 10 | TARGET_TOO_LARGE | REFUSAL | RUN | -- | TARGET | -- |
| 11 | VECTOR_FILE_TOO_LARGE | REFUSAL | RUN | -- | VECTOR_FILE | -- |
| 12 | VECTOR_FILE_PIN_MISMATCH | REFUSAL | RUN | -- | VECTOR_FILE | -- |
| 13 | BOM_NOT_ALLOWED | REFUSAL | RUN | -- | MANIFEST, EXPECTATION_FILE, VECTOR_FILE | -- |
| 14 | INVALID_UTF8 | REFUSAL | RUN | -- | MANIFEST, EXPECTATION_FILE, VECTOR_FILE | -- |
| 15 | JSON_SYNTAX | REFUSAL | RUN | -- | MANIFEST, VECTOR_FILE | -- |
| 16 | DUPLICATE_MEMBER | REFUSAL | RUN | -- | MANIFEST, VECTOR_FILE | -- |
| 17 | NESTING_TOO_DEEP | REFUSAL | RUN | -- | MANIFEST, VECTOR_FILE | -- |
| 18 | LONE_SURROGATE | REFUSAL | RUN | -- | MANIFEST, VECTOR_FILE | -- |
| 19 | VECTOR_FILE_MALFORMED | REFUSAL | RUN | -- | VECTOR_FILE | -- |
| 20 | NOT_AN_OBJECT | REFUSAL | RUN | -- | MANIFEST | -- |
| 21 | WRONG_TYPE | REFUSAL | RUN | -- | MANIFEST | -- |
| 22 | UNSUPPORTED_VERSION | REFUSAL | RUN | -- | MANIFEST | -- |
| 23 | UNKNOWN_MEMBER | REFUSAL | RUN | -- | MANIFEST | -- |
| 24 | MISSING_MEMBER | REFUSAL | RUN | -- | MANIFEST | -- |
| 25 | NUMBER_NOT_ALLOWED | REFUSAL | RUN | -- | MANIFEST | -- |
| 26 | WRONG_JSON_TYPE | REFUSAL | RUN | -- | MANIFEST | -- |
| 27 | FILES_EMPTY | REFUSAL | RUN | -- | MANIFEST | -- |
| 28 | TOO_MANY_FILES | REFUSAL | RUN | -- | MANIFEST | -- |
| 29 | SIDECARS_EMPTY | REFUSAL | RUN | -- | MANIFEST | -- |
| 30 | TOO_MANY_SIDECARS | REFUSAL | RUN | -- | MANIFEST | -- |
| 31 | INVALID_KIND | REFUSAL | RUN | -- | MANIFEST | -- |
| 32 | INVALID_ID | REFUSAL | RUN | -- | MANIFEST | -- |
| 33 | INVALID_PATH | REFUSAL | RUN | EMPTY_SEGMENT, DOT_SEGMENT, TRAILING_DOT, LEADING_HYPHEN, CHARACTER, SEGMENT_TOO_LONG, TOO_MANY_SEGMENTS, PATH_TOO_LONG, RESERVED_NAME | MANIFEST | -- |
| 34 | INVALID_DECIMAL | REFUSAL | RUN | -- | MANIFEST | -- |
| 35 | DECIMAL_OUT_OF_RANGE | REFUSAL | RUN | -- | MANIFEST | -- |
| 36 | INVALID_HEX | REFUSAL | RUN | -- | MANIFEST | -- |
| 37 | NOT_SORTED | REFUSAL | RUN | -- | MANIFEST | -- |
| 38 | DUPLICATE_PATH | REFUSAL | RUN | -- | MANIFEST | -- |
| 39 | CASE_FOLD_COLLISION | REFUSAL | RUN | -- | MANIFEST | -- |
| 40 | PATH_PREFIX_CONFLICT | REFUSAL | RUN | -- | MANIFEST | -- |
| 41 | SELF_PATH_CONFLICT | REFUSAL | RUN | -- | MANIFEST | -- |
| 42 | SIDECAR_CONFLICT | REFUSAL | RUN | -- | MANIFEST | -- |
| 43 | EXPECTATION_MALFORMED | REFUSAL | RUN | LINE_COUNT, CARRIAGE_RETURN, ESCAPED_NAME, DIGEST_LENGTH, DIGEST_CHARACTER, SEPARATOR, NAME_EMPTY, NAME_CHARACTER | EXPECTATION_FILE, EXPECTATION_ARGUMENT | -- |
| 44 | EXPECTATION_NAME_MISMATCH | REFUSAL | RUN | -- | EXPECTATION_FILE | -- |
| 45 | TOTAL_LIMIT_EXCEEDED | REFUSAL | RUN | -- | -- | -- |
| 46 | SCOPE_TOO_LARGE | REFUSAL | RUN | ENTRIES, DEPTH, ENTRY_PATH_LENGTH, SCOPE_PATH_BYTES | -- | -- |
| 47 | IDENTITY_UNAVAILABLE | REFUSAL | ENTRY | -- | -- | -- |
| 48 | SCOPE_ROOT_CHANGED | INVALIDATING | RUN | -- | -- | -- |
| 49 | EXPECTATION_MISMATCH | DEFINITIVE | RUN | -- | MANIFEST, TARGET | -- |
| 50 | MISSING | DEFINITIVE | ENTRY | -- | -- | `missing` |
| 51 | NOT_REGULAR_FILE | DEFINITIVE | ENTRY | PATH_COMPONENT, DIRECTORY, LINK, OTHER, DEVICE_BOUNDARY | -- | `notRegular` |
| 52 | SIZE_MISMATCH | DEFINITIVE | ENTRY | -- | -- | `sizeMismatch` |
| 53 | CONTENT_MISMATCH | DEFINITIVE | ENTRY | -- | -- | `contentMismatch` |
| 54 | COMPATIBILITY_DIGEST_MISMATCH | DEFINITIVE | ENTRY | -- | -- | `compatibilityMismatch` |
| 55 | ALIASED_PHYSICAL_FILE | DEFINITIVE | ENTRY | DECLARED_PATH, EXCLUDED_PATH | -- | `aliased` |
| 56 | EXTRA_FILE | DEFINITIVE | ENTRY | -- | -- | `extraFiles` |
| 57 | EXTRA_NON_REGULAR | DEFINITIVE | ENTRY | LINK, OTHER, DEVICE_BOUNDARY | -- | `extraNonRegular` |
| 58 | EXCLUDED_PATH_NOT_REGULAR | DEFINITIVE | ENTRY | PATH_COMPONENT, DIRECTORY, LINK, OTHER, DEVICE_BOUNDARY | -- | exclusions `notRegular` |
| 59 | SELF_PATH_CONTENT_DIFFERS | DEFINITIVE | ENTRY | -- | -- | exclusions `contentDiffers` |
| 60 | UNREADABLE | INDETERMINATE | ENTRY | PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT, VANISHED, DIRECTORY_UNREADABLE | -- | `unreadable` |
| 61 | REFUSED_BY_LIMIT | INDETERMINATE | ENTRY | DECLARED_SIZE | -- | `refusedByLimit` |
| 62 | CHANGED_DURING_VERIFICATION | INDETERMINATE | ENTRY (CHECK_MANIFEST); RUN with role TARGET (FINGERPRINT) | REPLACED, BYTES_READ, MODIFIED | TARGET | `changedDuringVerification` |
| 63 | NOT_CHECKED | INDETERMINATE | ENTRY | -- | -- | `notChecked` |
| 64 | SCOPE_DIRECTORY_UNREADABLE | INDETERMINATE | ENTRY | PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT, VANISHED | -- | `unreadableDirectories` |
| 65 | EXCLUDED_PATH_UNREADABLE | INDETERMINATE | ENTRY | PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT, VANISHED, CHANGED, DIRECTORY_UNREADABLE | -- | exclusions `unreadable` |
| 66 | EXCLUDED_SELF | NOTICE | ENTRY | -- | -- | exclusions `present` |
| 67 | EXCLUDED_SIDECAR | NOTICE | ENTRY | -- | -- | exclusions `present` |
| 68 | SELF_PATH_ABSENT | NOTICE | ENTRY | -- | -- | exclusions `absent` |
| 69 | SIDECAR_ABSENT | NOTICE | ENTRY | -- | -- | exclusions `absent` |
| 70 | HARD_LINK_PRESENT | NOTICE | ENTRY (CHECK_MANIFEST); RUN with role TARGET (FINGERPRINT) | -- | TARGET | `hardLinked` |
| 71 | EMPTY_DIRECTORY | NOTICE | ENTRY | -- | -- | `emptyDirectories` |

**Other closed values.**

- Severities, highest first (LC-6): INTERRUPTION, INPUT_UNAVAILABLE, REFUSAL, INVALIDATING, DEFINITIVE, INDETERMINATE,
  NOTICE.
- Reasons, in sort order: PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT, VANISHED, CHANGED, DIRECTORY_UNREADABLE,
  NOT_A_DIRECTORY, DIRECTORY, LINK, OTHER, DEVICE_BOUNDARY, PATH_COMPONENT, IDENTITY_UNAVAILABLE, LIMIT, DECLARED_SIZE,
  REPLACED, BYTES_READ, MODIFIED, DECLARED_PATH, EXCLUDED_PATH, ENTRIES, DEPTH, ENTRY_PATH_LENGTH, SCOPE_PATH_BYTES,
  EMPTY_SEGMENT, DOT_SEGMENT, TRAILING_DOT, LEADING_HYPHEN, CHARACTER, SEGMENT_TOO_LONG, TOO_MANY_SEGMENTS,
  PATH_TOO_LONG, RESERVED_NAME, LINE_COUNT, CARRIAGE_RETURN, ESCAPED_NAME, DIGEST_LENGTH, DIGEST_CHARACTER, SEPARATOR,
  NAME_EMPTY, NAME_CHARACTER.
- Roles, in sort order: SCOPE_ROOT, MANIFEST, EXPECTATION_FILE, EXPECTATION_ARGUMENT, TARGET, VECTOR_FILE.
- Outcomes: SUCCESS, NEGATIVE, INDETERMINATE, REFUSED, NO_INPUT, INTERRUPTED.
- Scope statuses: NOT_EVALUATED, PARTIAL, FULL.
- Expectation sources: NONE, ARGUMENT, SUMS_FILE. Comparisons: MATCH, MISMATCH, NOT_COMPARED.
- Manifest admission: ADMITTED, REFUSED, NOT_READ (the run stopped before the manifest was acquired).
- Receipt statuses: NOT_REQUESTED, NOT_ELIGIBLE, WRITTEN, FAILED.
- Error classes: C0, C1, C2, C3, C3a, C4, C5, C6, C7, C8, C9 (manifest); E0, E1, E2, E3, E4 (expectation).
- Operational diagnostics on standard error (never findings): INTERNAL_ERROR (exit 70), RECEIPT_WRITE_FAILED (exit 73;
  the result's receipt status is FAILED; it names the outcome and the residual: NONE, INVALIDATED, NOT_INVALIDATED or
  UNCERTAIN, RE-4), RECEIPT_CLEANUP_FAILED (beside RECEIPT_WRITE_FAILED when the residual is NOT_INVALIDATED or
  UNCERTAIN; exit 73), STDOUT_WRITE_FAILED (exit 73), and the usage codes of section 16.1 (exit 64).

**Per-file primary statuses** (`check`; LC-4):

| Status | Finding severity | Count | `content` | `compatibility` |
| --- | --- | --- | --- | --- |
| MATCHED | (no finding) | `matched` | MATCHED | MATCHED or NOT_DECLARED |
| CONTENT_MISMATCH | DEFINITIVE | `contentMismatch` | MISMATCHED | NOT_EVALUATED or NOT_DECLARED |
| COMPATIBILITY_DIGEST_MISMATCH | DEFINITIVE | `compatibilityMismatch` | MATCHED | MISMATCHED |
| SIZE_MISMATCH | DEFINITIVE | `sizeMismatch` | NOT_EVALUATED | NOT_EVALUATED or NOT_DECLARED |
| MISSING | DEFINITIVE | `missing` | NOT_EVALUATED | NOT_EVALUATED or NOT_DECLARED |
| NOT_REGULAR_FILE | DEFINITIVE | `notRegular` | NOT_EVALUATED | NOT_EVALUATED or NOT_DECLARED |
| UNREADABLE | INDETERMINATE | `unreadable` | NOT_EVALUATED | NOT_EVALUATED or NOT_DECLARED |
| REFUSED_BY_LIMIT | INDETERMINATE | `refusedByLimit` | NOT_EVALUATED | NOT_EVALUATED or NOT_DECLARED |
| CHANGED_DURING_VERIFICATION | INDETERMINATE | `changedDuringVerification` | NOT_EVALUATED | NOT_EVALUATED or NOT_DECLARED |
| NOT_CHECKED | INDETERMINATE | `notChecked` | NOT_EVALUATED | NOT_EVALUATED or NOT_DECLARED |

In each cell "X or NOT_DECLARED", NOT_DECLARED applies exactly when the entry declares no `sha256`. Every status other
than MATCHED gives one finding with that status's code, the entry's path and the status's reason.

**Fingerprint statuses** (`fingerprint`; FP-2, FP-3):

| Status | Reasons | Outcome | Digest reported |
| --- | --- | --- | --- |
| MATCH | -- | SUCCESS | yes |
| NOT_COMPARED | -- | SUCCESS | yes |
| MISMATCH | -- | NEGATIVE | yes |
| MISSING | -- | NO_INPUT | no |
| UNREADABLE | PERMISSION, BUSY, IO, PLATFORM_PATH_LIMIT, VANISHED | NO_INPUT | no |
| REFUSED | DIRECTORY, LINK, OTHER, IDENTITY_UNAVAILABLE, LIMIT | REFUSED | no |
| CHANGED_DURING_VERIFICATION | REPLACED, BYTES_READ, MODIFIED | INDETERMINATE | no |
| NOT_EVALUATED | -- | that of the finding that stopped the run | no |
| NOT_CHECKED | -- | INTERRUPTED | no |

**Exclusion statuses** (`check`; AX-11, AX-12):

| Path kind | Observation | Finding | Exclusion count |
| --- | --- | --- | --- |
| self | absent | SELF_PATH_ABSENT | `absent` |
| self | not a regular file | EXCLUDED_PATH_NOT_REGULAR | `notRegular` |
| self | regular, size or bytes differ from the manifest text | SELF_PATH_CONTENT_DIFFERS | `contentDiffers` |
| self | regular, bytes equal | EXCLUDED_SELF | `present` |
| self | could not be read or changed while read | EXCLUDED_PATH_UNREADABLE | `unreadable` |
| sidecar | absent | SIDECAR_ABSENT | `absent` |
| sidecar | regular file (never opened) | EXCLUDED_SIDECAR | `present` |
| sidecar | not a regular file | EXCLUDED_PATH_NOT_REGULAR | `notRegular` |
| self or sidecar | not recorded below a directory with an incomplete listing | EXCLUDED_PATH_UNREADABLE, reason DIRECTORY_UNREADABLE | `unreadable` |
| self or sidecar | not decided when the run was interrupted | (none) | `notChecked` |

**Limitations**, in sort order, with the condition under which each is attached:

| Code | Attached when |
| --- | --- |
| NO_SIGNATURE | always |
| SELF_REPORTED_BUILD | always |
| EXPECTATION_SOURCE_NOT_AUTHENTICATED | `expectation.source` is not NONE |
| NO_EXTERNAL_COMMITMENT | `expectation.source` is NONE: nothing from outside the inputs was compared |
| NOT_RACE_FREE | always (results and receipts) |
| DEFAULT_STREAM_ONLY | always (results and receipts) |
| TIME_NOT_AUTHENTICATED | receipts whose `checkedAt` is not "OMITTED" |

Conformance-run objects carry NO_SIGNATURE and SELF_REPORTED_BUILD only.

### 15.5 Assurance statements

- **AS-1** Every result and every receipt carries `assurance`: one assurance case (AS-3) and two ordered lists of
  statement identifiers, `establishes` and `doesNotEstablish`, selected by AS-4 for the object that carries them (AS-8).
  No other member and no other text of an output states what a run establishes.
- **AS-2** The statement registry is closed. Machine output carries the identifier; human-readable output prints the
  exact text below. The registry order is the order of the two tables. Statements are of two kinds: **aggregate**
  statements, which refer only to the outcome, the coverage scope and counts, the expectation source and comparison and
  the subject identity, all of which every result and every receipt contains; and the **per-file** statement
  E_FILE_STATUSES, which refers to the list of declared files and their statuses.

  Statements that a run can establish:

  | Identifier | Kind | Exact text |
  | --- | --- | --- |
  | `E_DIGEST` | aggregate | The reported SHA-512 digest was computed over the bytes read from the file's default data stream during this run. |
  | `E_FILE_MATCHES_EXPECTED` | aggregate | The digest equals the expected value supplied for this run. Assuming SHA-512 is collision resistant, the bytes read are the bytes from which that value was computed. |
  | `E_FILE_DIFFERS_FROM_EXPECTED` | aggregate | The digest does not equal the expected value supplied for this run: the bytes read are not the bytes from which that value was computed, or that value was not computed as the SHA-512 digest of a file's bytes. |
  | `E_NO_DIGEST` | aggregate | No digest is reported, for the reason reported, and nothing about the file's content was established. |
  | `E_MANIFEST_IDENTITY` | aggregate | The manifest text was admitted under WWIP 0.1, and the reported identity is its SHA-512 identity. |
  | `E_MANIFEST_MATCHES_EXPECTED` | aggregate | The manifest identity equals the expected value supplied for this run. Assuming SHA-512 is collision resistant, this is the manifest from which that value was computed. |
  | `E_MANIFEST_DIFFERS_FROM_EXPECTED` | aggregate | The manifest identity does not equal the expected value supplied for this run, so the scope was not evaluated against this manifest. |
  | `E_SCOPE_MATCHES_MANIFEST` | aggregate | Every file the manifest declares was found at exactly its declared path in the scope, read, and found to have its declared size and SHA-512 digest, and its declared SHA-256 value where one is declared; apart from directories and the declared exclusions, the scope held no other entry. |
  | `E_FILE_COUNTS` | aggregate | Each declared file has exactly one status, and the coverage counts give the number of declared files with each status; every file counted as matched was read and found to have its declared size and SHA-512 digest, and its declared SHA-256 value where one is declared. |
  | `E_FILE_STATUSES` | per-file | The files list gives each declared file's status; a file listed as MATCHED was read and found to have its declared size and SHA-512 digest, and its declared SHA-256 value where one is declared. |
  | `E_DISCREPANCY` | aggregate | At least one definitive difference between the scope and the manifest was observed; the coverage counts give the number of each kind. |
  | `E_STOPPED` | aggregate | The run stopped before the content of any declared file was evaluated, for the reason reported. |
  | `E_INTERRUPTED` | aggregate | The run was interrupted before it finished. Each check that completed before the interruption keeps the status it reached, whether definitive or indeterminate. Checks that did not complete are reported as not checked: they were not attempted, or they were abandoned when the interruption arrived and any bytes they had read were discarded. Nothing about them was established. |

  Statements of what a run does not establish (printed after the words "This run does not establish:"):

  | Identifier | Exact text |
  | --- | --- |
  | `N_AUTHENTICITY` | who produced or published the files, the manifest or any expected value (authenticity) |
  | `N_PROVENANCE` | how, from what or by whom the content was produced (provenance) |
  | `N_FRESHNESS` | that the content is current or is the latest version (freshness) |
  | `N_FACTUAL_VALIDITY` | that the content is accurate, safe or fit for any purpose (factual validity) |
  | `N_CERTIFICATION` | any independent audit, certification or endorsement |
  | `N_TIME` | when the content was produced or checked (no authenticated time) |
  | `N_EXPECTATION_SOURCE` | that the expected value came from a trustworthy source: a value obtained from the same place as the file or the manifest cannot show that either is genuine |
  | `N_MANIFEST_ANCHOR` | that this manifest is the intended one: no expected manifest identity was supplied, so anyone able to change the files could also have changed the manifest to match them |
  | `N_NOTHING_COMPARED` | that these bytes are any particular expected bytes: no expected value was supplied, so nothing was compared |
  | `N_OUTSIDE_SCOPE` | anything about files or directories outside the declared scope |
  | `N_SIDECAR_CONTENT` | the content of the declared sidecar files, which this manifest excludes from verification |
  | `N_METADATA` | file metadata: permissions, ownership, timestamps, alternate data streams or extended attributes |
  | `N_LATER_STATE` | that the files still hold these bytes: they were read once during this run, and the verification is not race-free |
  | `N_MISMATCH_CAUSE` | which of the compared values is wrong, or why they differ |
  | `N_UNRESOLVED` | anything about the declared files, exclusions or directories whose checks did not complete or did not reach a result |
  | `N_INPUT_CONTENT` | anything about the content of inputs that were not evaluated |

- **AS-3** Assurance cases (closed). Exactly one case applies to every result and receipt; the conditions partition all
  results (`outcome` is defined by LC-6, `complete` by LC-7).

  | Case | Operation | Condition |
  | --- | --- | --- |
  | `FP_MATCH` | FINGERPRINT | `fingerprint.status` is MATCH |
  | `FP_MISMATCH` | FINGERPRINT | `fingerprint.status` is MISMATCH |
  | `FP_DIGEST_ONLY` | FINGERPRINT | `fingerprint.status` is NOT_COMPARED |
  | `FP_NO_DIGEST` | FINGERPRINT | the outcome is not INTERRUPTED, and `fingerprint.status` is MISSING, UNREADABLE, REFUSED, CHANGED_DURING_VERIFICATION or NOT_EVALUATED |
  | `FP_INTERRUPTED` | FINGERPRINT | the outcome is INTERRUPTED (status NOT_CHECKED, or NOT_EVALUATED when the interruption came before EVALUATION) |
  | `CM_COMPLETE_EXPECTED` | CHECK_MANIFEST | `complete` is true and `expectation.comparison` is MATCH |
  | `CM_COMPLETE_UNANCHORED` | CHECK_MANIFEST | `complete` is true and `expectation.source` is NONE |
  | `CM_MANIFEST_MISMATCH` | CHECK_MANIFEST | outcome NEGATIVE, and a finding EXPECTATION_MISMATCH is present |
  | `CM_DISCREPANCY` | CHECK_MANIFEST | outcome NEGATIVE without EXPECTATION_MISMATCH |
  | `CM_INDETERMINATE` | CHECK_MANIFEST | outcome INDETERMINATE |
  | `CM_NOT_EVALUATED` | CHECK_MANIFEST | outcome REFUSED or NO_INPUT |
  | `CM_INTERRUPTED` | CHECK_MANIFEST | outcome INTERRUPTED |

- **AS-4** Selection. `establishes` is the case's base list plus every conditional addition whose condition holds;
  `doesNotEstablish` is the base set plus every addition whose condition holds. Both lists are in registry order and
  contain no repetition. "The object lists the files" means that the `files` member of the object that carries the
  assurance is an array.

  | Case | `establishes` base | Conditional additions to `establishes` |
  | --- | --- | --- |
  | `FP_MATCH` | E_DIGEST, E_FILE_MATCHES_EXPECTED | -- |
  | `FP_MISMATCH` | E_DIGEST, E_FILE_DIFFERS_FROM_EXPECTED | -- |
  | `FP_DIGEST_ONLY` | E_DIGEST | -- |
  | `FP_NO_DIGEST` | E_NO_DIGEST | -- |
  | `FP_INTERRUPTED` | E_INTERRUPTED | -- |
  | `CM_COMPLETE_EXPECTED` | E_MANIFEST_IDENTITY, E_MANIFEST_MATCHES_EXPECTED, E_SCOPE_MATCHES_MANIFEST | -- |
  | `CM_COMPLETE_UNANCHORED` | E_MANIFEST_IDENTITY, E_SCOPE_MATCHES_MANIFEST | -- |
  | `CM_MANIFEST_MISMATCH` | E_MANIFEST_IDENTITY, E_MANIFEST_DIFFERS_FROM_EXPECTED | -- |
  | `CM_DISCREPANCY` | E_MANIFEST_IDENTITY, E_FILE_COUNTS, E_DISCREPANCY | E_MANIFEST_MATCHES_EXPECTED when the comparison is MATCH; E_FILE_STATUSES when the object lists the files |
  | `CM_INDETERMINATE` | E_MANIFEST_IDENTITY | E_MANIFEST_MATCHES_EXPECTED when the comparison is MATCH; E_FILE_COUNTS when the scope is not NOT_EVALUATED; E_FILE_STATUSES when the object lists the files |
  | `CM_NOT_EVALUATED` | E_STOPPED | E_MANIFEST_IDENTITY when the manifest was admitted; E_MANIFEST_MATCHES_EXPECTED when the comparison is MATCH |
  | `CM_INTERRUPTED` | E_INTERRUPTED | E_MANIFEST_IDENTITY when the manifest was admitted; E_MANIFEST_MATCHES_EXPECTED when the comparison is MATCH; E_FILE_COUNTS when the scope is not NOT_EVALUATED; E_FILE_STATUSES when the object lists the files |

  `doesNotEstablish` base set, in every result and receipt: N_AUTHENTICITY, N_PROVENANCE, N_FRESHNESS,
  N_FACTUAL_VALIDITY, N_CERTIFICATION, N_TIME. Additions:

  | Addition | Condition |
  | --- | --- |
  | N_EXPECTATION_SOURCE | `expectation.source` is not NONE |
  | N_MANIFEST_ANCHOR | CHECK_MANIFEST, `expectation.source` is NONE, and the manifest was admitted |
  | N_NOTHING_COMPARED | case FP_DIGEST_ONLY |
  | N_OUTSIDE_SCOPE | CHECK_MANIFEST and the scope is not NOT_EVALUATED |
  | N_SIDECAR_CONTENT | CHECK_MANIFEST, the scope is not NOT_EVALUATED, and the manifest declares `sidecarPaths` |
  | N_METADATA | a digest was computed (FINGERPRINT), or the scope is not NOT_EVALUATED (CHECK_MANIFEST) |
  | N_LATER_STATE | the same condition as N_METADATA |
  | N_MISMATCH_CAUSE | case FP_MISMATCH, CM_MANIFEST_MISMATCH or CM_DISCREPANCY |
  | N_UNRESOLVED | CHECK_MANIFEST and a finding of severity INDETERMINATE, INVALIDATING or INTERRUPTION is present in the run |
  | N_INPUT_CONTENT | FINGERPRINT without a digest (status other than MATCH, MISMATCH and NOT_COMPARED), or CHECK_MANIFEST with the scope NOT_EVALUATED |

- **AS-5** Prohibitions. No output, human-readable or machine-readable, may: (a) present a digest match as establishing
  authenticity, provenance, freshness, completeness beyond the declared scope or factual validity; (b) state a
  sentence of the `establishes` table that AS-4 did not select; (c) summarize a run with a check mark or badge, or with
  any of the words "verified", "valid", "authentic", "trusted" or "certified" (no output uses them as a summary).
- **AS-6** Human-readable output prints, in this order: the operation; the outcome; for CHECK_MANIFEST, the coverage line
  with the scope status and `complete`; the line "Authenticity: not established"; the selected `establishes` texts under
  the heading "Establishes:"; the selected `doesNotEstablish` texts under the heading "This run does not establish:";
  and, when an expectation was used, the text of N_EXPECTATION_SOURCE beside the expectation line. Everything else about
  the layout is informative.
- **AS-7** The receipt's fixed `statement` accompanies `assurance` and never replaces it.
- **AS-8** Truthfulness for each object. AS-4 is applied to each emitted object: a receipt's `assurance` is selected from
  the same run as its result, with "the object lists the files" evaluated for the receipt itself. No selected statement
  refers to a member the object does not contain: aggregate statements need only what both objects contain; the per-file
  statement E_FILE_STATUSES is selected only for an object whose `files` member is an array; E_NO_DIGEST, E_STOPPED and
  E_INTERRUPTED, which refer to reasons and statuses that only results carry, are selected only for cases that are never
  eligible for a receipt (RE-2). A default receipt (`files` OMITTED) therefore carries the assurance of its result
  without E_FILE_STATUSES, and a receipt made with `--receipt-files` carries exactly its result's assurance.

### 15.6 Ordering and determinism

- **OS-1** The verification result 0.1 has exactly the members of section 15.1, and the conformance run 0.1 exactly the
  members of section 15.3.
- **OS-2** The receipt 0.1 has exactly the members of section 15.2. Its identity is its L1 digest under the tag
  `walletwall.integrity/0.1/verification-receipt` (section 8).
- **OS-3** Ordering. `findings` are sorted by: run findings (`path` null) before entry findings; then `path` bytes,
  ascending; then code, in the order of section 15.4; then reason, in the order of section 15.4 (null first); then role,
  in the order of section 15.4 (null first). `files` follow the manifest's `files` order. `limitations`, `establishes`
  and `doesNotEstablish` follow their registry order.
- **OS-4** Determinism. Identical inputs, file contents, limits and platform observations give byte-identical results,
  receipts and conformance runs, except for results and conformance runs with outcome INTERRUPTED and receipts that
  contain `checkedAt`.
- **OS-5** Results never contain a clock reading. `checkedAt` exists only in receipts, and only by opt-in
  (`--receipt-time`).
- **OS-6** No result, receipt or conformance run contains an operating-system path, a file's content or an expected
  value. Inputs named on the command line are identified only by `role`; scope entries by RelPath or PathRef.

Results, receipts and conformance runs are emitted as JCS-WW text followed by one LF.

### 15.7 Output channels

- **OC-1** Standard output. With `--json`, for every outcome, standard output carries exactly the result's (or the
  conformance run's) JCS-WW text followed by one LF; for exit codes 64 and 70 it is empty; after a second interrupt
  request (LC-5 c) it may be incomplete and MUST NOT be used. Without `--json`, it carries human-readable text (AS-6).
  Standard error carries diagnostics: codes, roles, RelPaths, PathRefs, outcomes and the user's own argument paths;
  never file content or expected values.
- **OC-2** `--help` and `--version` write to standard output, exit 0, read no file, and state that the implementation
  is experimental, pre-release and unaudited.
- **OC-3** If writing standard output fails, the exit code is 73 (EX-3); the verifier does not retry.

## 16. Command line and exit codes

### 16.1 Commands and usage errors (exit 64; no result)

The command set of WWIP 0.1's offline verifier is closed:

```text
evidence-verify fingerprint <file> [--expect-sha512 <hex> | --expect-sums <file>] [--json] [--receipt <path> [--receipt-time]]
evidence-verify check --manifest <file> --root <dir> [--expect-manifest <hex> | --expect-sums <file>] [--json]
                [--receipt <path> [--receipt-files] [--receipt-time]]
evidence-verify vectors [--json]
evidence-verify --help | --version
```

Tokens. The first argument is the command (or `--help` or `--version`, which take no further argument). After it, an
argument that begins with `-` and is longer than one character is an option; an option that takes a value takes the
next argument as its value, whatever it is; every other argument is an operand. An option is recognized only by its
exact spelling (`--receipt=out.json` is not an option of WWIP 0.1 and is UNKNOWN_OPTION).

Usage checks run in this order; each check examines the whole command line before the next check runs, and the first
failure is reported on standard error with its code:

| # | Code | When |
| --- | --- | --- |
| 1 | UNKNOWN_COMMAND | there is no first argument, or it is not a command, `--help` or `--version` |
| 2 | UNKNOWN_OPTION | an option is not defined for the command (including any option that names another algorithm) |
| 3 | MISSING_ARGUMENT | an option that takes a value has none, or a required option or operand is absent |
| 4 | REPEATED_OPTION | an option appears twice |
| 5 | UNEXPECTED_ARGUMENT | an operand the command does not take |
| 6 | CONFLICTING_OPTIONS | two expectation sources, or `--receipt-files` or `--receipt-time` without `--receipt` |
| 7 | ARGUMENT_NOT_REPRESENTABLE | a path argument contains U+FFFD or an unpaired surrogate (NP-8) |
| 8 | OUTPUT_EXISTS | the receipt path's final component exists, of any type, including a link (AX-13 a) |
| 9 | OUTPUT_PARENT_INVALID | the receipt path's parent does not exist or is not a directory (AX-13 c) |
| 10 | OUTPUT_INSIDE_SCOPE | the receipt's parent lies inside the scope, or cannot be shown to lie outside it (AX-13 d; checked after the scope root is acquired) |

### 16.2 Exit codes

- **EX-1** Codes. Each code belongs to one of three groups: a verification outcome (content was evaluated, or the scope
  root changed), a pre-evaluation outcome (the run stopped before evaluating content), or an operational failure (the
  invocation, the implementation, an output or the process failed).

  | Code | Name | Group | Meaning | Result on standard output |
  | --- | --- | --- | --- | --- |
  | 0 | SUCCESS | verification outcome | outcome SUCCESS, and every requested output was written | yes |
  | 1 | NEGATIVE | verification outcome | outcome NEGATIVE: a definitive difference, a failed conformance vector or an expectation mismatch | yes |
  | 3 | INDETERMINATE | verification outcome | outcome INDETERMINATE: some required check did not reach a result and no definitive difference was found, or the scope root changed during the run (before or after EVALUATION started) | yes |
  | 2 | REFUSED | pre-evaluation outcome | outcome REFUSED: an input or a precondition was refused by a WWIP rule | yes |
  | 66 | NO_INPUT | pre-evaluation outcome | outcome NO_INPUT: a command input does not exist or could not be read | yes |
  | 64 | USAGE | operational failure | the invocation is invalid; nothing was evaluated | no |
  | 70 | INTERNAL | operational failure | the implementation failed; no result is claimed | no |
  | 73 | OUTPUT_FAILED | operational failure | a requested receipt or the result on standard output could not be written | the result, if standard output works |
  | 130 | INTERRUPTED | operational failure | outcome INTERRUPTED: the run was stopped by an interrupt or termination request | yes (LC-5) |

- **EX-2** Precedence. When several conditions hold, the code is the first of: 70, 64, 130, 73, 66, 2, 1, 3, 0.
  Conditions that stop the run (LC-2) prevent later conditions from arising, so most combinations cannot occur; the
  combinations that can are fixed by EX-5.
- **EX-3** The outcome determines the code, except that 73 replaces 0, 1, 2, 3 and 66 when a requested receipt was not
  written (receipt status FAILED) or standard output failed; 70 and 64 replace everything.
- **EX-4** Command and condition matrix. "n/a" means the condition cannot arise for that command.

  | Row | Condition | `fingerprint` | `fingerprint` with expectation | `check` | `check` with expectation | `vectors` |
  | --- | --- | --- | --- | --- | --- | --- |
  | X01 | every check passed | 0 (NOT_COMPARED: digest generated) | 0 (MATCH) | 0 (complete; NO_EXTERNAL_COMMITMENT) | 0 (complete, MATCH) | 0 |
  | X02 | the expected value does not match | n/a | 1 | n/a | 1 (scope not evaluated) | n/a |
  | X03 | a definitive scope difference (the DEFINITIVE per-file statuses, ALIASED_PHYSICAL_FILE, EXTRA_FILE, EXTRA_NON_REGULAR, EXCLUDED_PATH_NOT_REGULAR, SELF_PATH_CONTENT_DIFFERS) | n/a | n/a | 1 | 1 | n/a |
  | X04 | a conformance vector failed | n/a | n/a | n/a | n/a | 1 |
  | X05 | partial evaluation only (UNREADABLE, REFUSED_BY_LIMIT, CHANGED_DURING_VERIFICATION, SCOPE_DIRECTORY_UNREADABLE, EXCLUDED_PATH_UNREADABLE) | n/a | n/a | 3 | 3 | n/a |
  | X06 | partial evaluation and a definitive difference: the scope stays PARTIAL, `complete` false, and every indeterminate status, finding and count is kept | n/a | n/a | 1 | 1 | n/a |
  | X07 | the scope root changed during the run, with or without definitive, indeterminate or notice findings | n/a | n/a | 3 | 3 | n/a |
  | X08 | the target changed after it was inspected or while it was read, including growth past the file limit between T5 and T6 (CHANGED_DURING_VERIFICATION) | 3 | 3 | n/a | n/a | n/a |
  | X09 | unsupported algorithm: an unknown digest member in a manifest entry (UNKNOWN_MEMBER) | n/a | n/a | 2 | 2 | n/a |
  | X10 | unsupported algorithm: an expected value of another length, for example a SHA-256 value, as an argument or in a sums file (EXPECTATION_MALFORMED, DIGEST_LENGTH) | n/a | 2 | n/a | 2 | n/a |
  | X11 | unsupported algorithm: an option that names another algorithm (UNKNOWN_OPTION) | 64 | 64 | 64 | 64 | 64 |
  | X12 | unsupported manifest version (UNSUPPORTED_VERSION) | n/a | n/a | 2 | 2 | n/a |
  | X13 | invalid arguments (section 16.1) | 64 | 64 | 64 | 64 | 64 |
  | X14 | malformed manifest (classes C2 to C9) | n/a | n/a | 2 | 2 | n/a |
  | X15 | malformed expectation (classes E2 to E4, or a malformed argument value) | n/a | 2 | n/a | 2 | n/a |
  | X16 | malformed or mis-pinned vector file (classes V2 to V5) | n/a | n/a | n/a | n/a | 2 |
  | X17 | a command input does not exist or cannot be read (scope root, manifest, sums file, target, vector file) | 66 | 66 | 66 | 66 | 66 |
  | X18 | an auxiliary input (manifest, sums file, vector file) or the scope root, while it is acquired, is a link, has the wrong type, changed while it was read or resolved (INPUT_CHANGED_DURING_READ), or has no identity | n/a | 2 (sums file) | 2 | 2 | 2 |
  | X19 | an in-scope entry, directories included, has no identity (IDENTITY_UNAVAILABLE) | n/a | n/a | 2 | 2 | n/a |
  | X20 | resource limit: an input file too large (manifest, sums file, target, vector file) | 2 | 2 | 2 | 2 | 2 |
  | X21 | resource limit: total declared bytes, scope entries, depth, entry path length or scope path bytes | n/a | n/a | 2 | 2 | n/a |
  | X22 | resource limit: a declared size above the file limit (S1) | n/a | n/a | 3, or 1 with a definitive difference | 3, or 1 with a definitive difference | n/a |
  | X23 | interrupted (LC-5) | 130 | 130 | 130 | 130 | 130 |
  | X24 | receipt path exists, its parent is not a usable directory, or it lies (or cannot be shown not to lie) inside the scope | 64 | 64 | 64 | 64 | 64 (no receipt option: UNKNOWN_OPTION) |
  | X25 | receipt requested, run not eligible (RE-2) | the run's code: 2, 3, 66 or 130 | the run's code: 2, 3, 66 or 130 | the run's code: 2, 66 or 130 | the run's code: 2, 66 or 130 | n/a |
  | X26 | receipt write failed after the file was created, or exclusive creation failed | 73 | 73 | 73 | 73 | n/a |
  | X27 | standard output could not be written | 73 | 73 | 73 | 73 | 73 |
  | X28 | internal error | 70 | 70 | 70 | 70 | 70 |
  | X29 | `--help` or `--version` | 0 | 0 | 0 | 0 | 0 |
  | X30 | the fingerprint target is a link, is not a regular file, or has no identity (REFUSED) | 2 | 2 | n/a | n/a | n/a |

- **EX-5** Combined conditions. Each row is normative and is a conformance test.

  | Row | Conditions | Code | Why |
  | --- | --- | --- | --- |
  | Y01 | a usage error and a malformed manifest | 64 | ARGUMENTS precede ACQUISITION; the manifest is never read |
  | Y02 | an existing receipt path and a malformed manifest | 64 | OUTPUT_PREFLIGHT precedes ACQUISITION |
  | Y03 | a missing scope root and a malformed manifest | 66 | the root is acquired first (AX-10); the manifest is never read (admission NOT_READ) |
  | Y04 | a refused manifest and a requested receipt | 2 | not eligible; no receipt file |
  | Y05 | an expectation mismatch (`check`) and a total above the limit | 1 | COMPARISON stops the run before PRECHECK |
  | Y06 | a definitive difference and an unreadable file | 1 | DEFINITIVE outranks INDETERMINATE (LC-6); the scope stays PARTIAL |
  | Y07 | a changed scope root and a definitive difference | 3 | INVALIDATING outranks DEFINITIVE |
  | Y08 | an interruption after a definitive difference was found | 130 | INTERRUPTION outranks every finding |
  | Y09 | a complete run and a failed receipt write | 73 | EX-2 |
  | Y10 | a definitive difference and a failed receipt write | 73 | EX-2 |
  | Y11 | a refused run and a failed standard output | 73 | EX-2 |
  | Y12 | an interruption and a failed standard output | 130 | EX-2 |
  | Y13 | several manifest defects in different classes | 2 | exactly one error: the first failing check (section 9.2) |
  | Y14 | several manifest defects in one class | 2 | exactly one error: A-ORDER-1 |
  | Y15 | a definitive difference, an unreadable directory and an extra file | 1 | every condition is counted and reported; the code follows LC-6 |
  | Y16 | an internal error after the receipt was written | 70 | EX-2; the written receipt file remains |

- **EX-6** Outcome kept when the code changes. When 73 replaces the code of the run's outcome, the outcome is still
  reported: the result keeps its `outcome` member (with receipt status FAILED when the receipt failed), and the
  operational diagnostic on standard error (RECEIPT_WRITE_FAILED or STDOUT_WRITE_FAILED) names the outcome, so it
  remains available when standard output itself failed.

## 17. Resource limits

- **LM-1** Limits of WWIP 0.1. The names are the member names of `limits` in results and receipts.

  | Member | Value | Enforced |
  | --- | --- | --- |
  | `manifestTextBytes` | 8,388,608 | acquisition: `lstat` size before reading; the read stops at limit + 1 |
  | `expectationFileBytes` | 4,096 | acquisition of a sums file, likewise |
  | `nestingDepth` | 3 | the strict JSON reader (TU-1 step 4) |
  | `filesMax` | 10,000 (at least 1) | admission class C6 |
  | `sidecarsMax` | 8 (at least 1 when present) | admission class C6 |
  | `pathBytes` | 240 | admission class C8 |
  | `pathSegments` | 16 | admission class C8 |
  | `segmentBytes` | 64 | admission class C8 |
  | `fileBytes` | 4,294,967,296 (2^32), inclusive | S1 (declared), T5 (actual, from `lstat`), T6 (actual, from the open handle) |
  | `totalBytes` | 68,719,476,736 (2^36) of declared bytes, inclusive | PRECHECK, exact sum (TOTAL_LIMIT_EXCEEDED above it) |
  | `scopeEntries` | 100,000 entries below the root (files, directories, links and other entries; the root not counted) | ENUMERATION |
  | `scopeDepth` | 64 (the root is depth 0; an entry at depth 65 is refused) | ENUMERATION |
  | `entryPathBytes` | 4,096 bytes of an entry's relative path (name bytes joined by "/") | ENUMERATION |
  | `scopePathBytes` | 33,554,432 bytes of relative paths over the whole enumeration | ENUMERATION |
  | `hashChunkBytes` | 1,048,576 | every read (S7, T7, auxiliary reads) |

  The conformance vector file limits, `vectorFileBytes` = 33,554,432 and `vectorNestingDepth` = 16, appear only in
  conformance-run objects (section 15.3).
- **LM-2** Every limit comparison uses exact integer arithmetic (CT-6).
- **LM-3** The manifest text limit is at least the compact canonical size of a manifest at every structural maximum
  (10,000 entries with 240-byte paths, 20-digit sizes and both digests, a 128-character id, a 240-byte self path and
  eight 240-byte sidecars), measured at 4,992,465 bytes, with a 2-space indented form of 5,412,552 bytes. Every
  structurally admissible manifest is therefore admissible in canonical form. Text larger than the limit is refused with
  MANIFEST_TOO_LARGE, which precedes every other manifest check after the entry check.
- **LM-4** Enumeration limits are checked in the canonical traversal order (FB-6), so the reported reason is
  deterministic, and the work is bounded: the traversal stops at the first limit exceeded.

SHA-512 is defined for messages shorter than 2^128 bits (FIPS 180-4). The limits above are WalletWall admission limits,
unrelated to the function's capability. A browser verifier's limits are not set by this version; a browser verifier
needs its own observation model, specified and approved before any browser implementation.

## 18. Historical records

WWIP keeps five things apart. None of them is "valid forever".

| Property | What WalletWall commits to | What can change |
| --- | --- | --- |
| **Format interpretability** | every published version's specification and a reference verifier stay available, so a historical object is always read under its own version | nothing about the format; this is a commitment of process |
| **Reproducibility** | the same bytes and the published rules give the same digest, to anyone, at any time | nothing: it is a deterministic function |
| **Current cryptographic strength** | report the algorithm's present assessment beside any historical result | **strength can fall**: collision, preimage or signature attacks improve, and a match under a weakened algorithm establishes less than it did |
| **Authentication at the relevant time** | only what signatures and their key status at that time establish (for example WallPrint acceptance ledgers and checkpoints) | a later key compromise or algorithm break can make old signatures forgeable; repository history and local timestamps are not independently authenticated time |
| **Renewed commitments** | a later SHA-512 manifest or attestation over historical bytes shows the bytes existed when the renewal was made, as far as the renewal's own evidence shows | a renewal never strengthens the original retroactively |

Historical records are never rewritten, re-digested or reinterpreted. They can be **renewed**: new objects, new
identities, the old ones kept (the RFC 4998 distinction between timestamp renewal and hash-tree renewal).

**Scope of external dates.** The deprecation and disallowance dates in NIST IR 8547 are NIST transition guidance for
systems that follow NIST standards, notably U.S. federal systems. They are not universal legal deadlines. WWIP uses them
as planning benchmarks only.

**Three different kinds of quantum statement.** *Query complexity* (Grover's about 2^(n/2) queries for preimages;
Brassard, Hoyer and Tapp's about 2^(n/3) queries for collisions) counts oracle calls on an idealized machine.
*Practical cost estimates* (for example surface-code resource estimates) count physical resources and time, and are far
higher. *Security categories* (NIST IR 8547 Table 1) are benchmarks defined against reference attacks on AES and
SHA-2/SHA-3, not predictions of cost or of dates. WWIP 0.1 makes no post-quantum assurance claim.

## 19. Reserved (informative)

- **Attestations.** A future WWIP version may define an attestation over a manifest identity using WallPrint's
  construction. It requires owner approval, a key ceremony and independent professional review. Any post-quantum
  attestation would have to cover SHA-512 descriptors, because FIPS 204 section 5.4 and FIPS 205 section 10.2 require the
  signed digest's collision strength to meet the parameter set's.
- **Batch commitments** (Merkle trees) are deferred.
- **Browser verification** is deferred: it needs its own observation model (a browser cannot obtain file identities or
  link information) and its own privacy boundary, specified and approved before any implementation.

## 20. Conformance and invariants

- **CN-1** An implementation conforms to WWIP 0.1 for a layer when it passes every conformance test family for that
  layer, produces exactly the outputs, assurance statements, outcomes and exit codes of this document for every
  scenario, refuses everything this document refuses with the specified code, and emits no code, reason, role,
  statement identifier or member outside section 15.

Security invariants (each pinned by a test in the reference implementation):

| Id | Invariant |
| --- | --- |
| I-1 | No output asserts a property outside the dimension its checks establish; there is no aggregate "verified" value |
| I-2 | No field value selects an algorithm, canonicalization or domain; versions and operations do |
| I-3 | No WWIP object type has SHA-256 as its only digest; `sha256` never substitutes for `sha512` |
| I-4 | No existing protocol or historical digest is reinterpreted, re-encoded or rewritten |
| I-5 | One preimage construction for L1; the tag registry is closed and prefix-free |
| I-6 | Canonicalization and admission refuse; they never coerce, drop or repair |
| I-7 | Verification transmits nothing: no network module is reachable from the verifier's code |
| I-8 | Every limit is enforced before or during the work it bounds; refusals are fixed outcomes |
| I-9 | An unknown version is refused, never read under another version |
| I-10 | A missing expectation gives NOT_COMPARED; absence is not failure |
| I-11 | Verification is a pure function of inputs, file contents, limits and platform observations: no randomness, and no clock unless the user opts in (OS-4 exemptions) |
| I-12 | A digest never establishes authenticity; WWIP 0.1 contains no signing |
| I-13 | Declared paths are matched by exact bytes against enumeration; the operating system never resolves a declared name |
| I-14 | Links, junctions and reparse points reported as links are never traversed |
| I-15 | Every declared file has exactly one primary status, and `declared` equals the sum of the primary-status counts |
| I-16 | `complete` is true only as LC-7 defines |
| I-17 | The exclusion set is closed (self and declared sidecars) and every exclusion is reported |
| I-18 | Receipts are created exclusively, outside the scope's real path and identity chain |
| I-19 | Identical inputs give byte-identical canonical results (OS-4 exemptions) |
| I-20 | No output claims race-free verification, authenticated time, FIPS validation, independent audit, certification or runtime self-attestation |
| I-21 | No file-system name decoded to text is used for matching or for any file-system operation (NP-1) |
| I-22 | Every WWIP object is ASCII-only (TU-3) |
| I-23 | A definitive difference is never reported as merely indeterminate, and an indeterminate check never as definitive: the outcome follows LC-6 |
| I-24 | Every declared file and every declared exclusion has exactly one status in every result in which EVALUATION started, and the invariants of CT-2 and CT-3 hold |
| I-25 | Receipts are produced only for eligible runs (RE-2); a receipt is reported WRITTEN only after it was written, synchronized and closed; otherwise the verifier reports FAILED, returns no identity, never reopens, renames or deletes a path, and invalidates only the file it created, through that file's descriptor (RE-4); a residual file is never a receipt, and an incomplete one fails consumer validation (RE-8, RE-10) |
| I-26 | No schema member states an experimental, pre-release, audit, certification or maturity status |
| I-27 | Verification refuses, rather than proceeds, when a required identity is unavailable (ID-2), and an unavailable identity never satisfies an identity comparison (ID-1) |
| I-28 | No traversal crosses a link, a junction, an entry the platform reports as a link, or a device boundary (FB-4, FB-5) |
| I-29 | Every assurance sentence in an output is selected by AS-4 for that object (AS-8), and no output summarizes a run as verified (AS-5) |
| I-30 | No output contains an operating-system path, file content or an expected value (OS-6, EP-8) |
| I-31 | Entry into EVALUATION is the boundary for content evaluation: a result in which EVALUATION never started has scope NOT_EVALUATED, null counts and files, and selects no statement that implies payload content was evaluated (LC-1, LC-3) |

## Appendix A. Reference implementation architecture in this repository

The reference implementation is built on the shared primitives that already exist in this repository and changes none
of them. Each layer imports only what its allow-list names; the allow-list governs static import specifiers and the
files they resolve to, and dynamic `import()` and `require` are forbidden in every production layer.

- **DL-1** Layers.

  | Layer | Location | Allowed imports | Runs in |
  | --- | --- | --- | --- |
  | L1 Shared primitives (exist; unchanged) | `packages/mcp/src/preimage.ts`, `packages/mcp/src/canonical.ts` (with `errors.ts`), `packages/mcp/src/wallprint/strict-json.ts`, `packages/wallprint-web/lib/canonical-form.ts` | as before | Node; all but `canonical.ts` also in browsers |
  | L2 Pure integrity core | `packages/evidence-integrity/src/core/` | modules of L2; `packages/mcp/src/wallprint/strict-json.ts` | Node and browsers |
  | L3 Node identity binding | `packages/evidence-integrity/src/node/identity.ts` | L2; `canonical.ts`; `preimage.ts`; `node:crypto` (the named import `createHash` only) | Node |
  | L4 Internal file-system adapter | `packages/evidence-integrity/src/node/fs-adapter.ts` | L2; `node:fs`; `node:path`; `node:crypto` (`createHash` only, for streaming file digests) | Node |
  | L5 Command-line entry point | `scripts/evidence-verify.ts` | L2, L3, L4; the `process` global | Node |
  | L6 Conformance harness | `packages/evidence-integrity/test/`, `conformance/wwip-vectors-0.1.json`, `conformance/wwip-python/` | tests: L2 to L5 and Node's built-in modules other than network modules; the Python confirmer: the Python standard library only | Node, Python |
  | L7 Future browser adapter (not implemented) | decided with the browser observation model | L2; `preimage.ts`; `canonical-form.ts`; Web Crypto | browsers |

- **DL-2** Purity of the core. File-system access never enters L2. L2 receives observations as data and returns
  decisions and output objects as data. L2 uses no global with input, output, time or randomness: not `process`,
  `Buffer`, `fetch`, `XMLHttpRequest`, `WebSocket`, `setTimeout`, `setInterval`, `queueMicrotask`, `Date`,
  `Math.random`, `crypto`, `performance`, `require` or `import()`. `TextDecoder` and `TextEncoder` are allowed. L2 takes
  no function from its callers, so there is no injection seam through which a caller could replace a computation of the
  shipped path; its run procedures are generators that yield requests as data and receive observations as data.
- **DL-3** Identity and serialization. L3 is the only layer that computes L1 identities and serializes outputs:
  `canonicalize`, then `domainSeparatedBytes` with a registry tag (TU-6), then SHA-512 from `node:crypto`.
- **DL-4** The file-system adapter is internal. Every file-system operation of the offline verifier, including the
  receipt write, is performed by L4. L4 is exported from no package entry point and is imported only by L5 and by tests.
  L5 imports only L4's production construction; the command-line entry point exports nothing and accepts no adapter,
  file-system object or function parameter. Tests reach a fault-injecting construction of L4 that L5 does not import,
  so a test cannot certify the shipped path with a substituted adapter.
- **DL-5** No cycles. L1 imports nothing from L2 to L7. L2 imports no other evidence-integrity layer. L3 and L4 do not
  import each other or L5. Nothing under `packages/mcp/` or `plugin/` imports `packages/evidence-integrity/`.
- **DL-6** One construction, one canonicalizer per runtime. `packages/evidence-integrity/` contains no canonicalizer and
  no preimage construction of its own: Node code uses `canonical.ts` and `preimage.ts`. No code is copied.
- **DL-7** Not shipped. The relative closures of `packages/mcp/src/main.ts` and `server.ts` reach no evidence-integrity
  module, and the bundle, the MCPB, the plugin manifest and the plugin artifact records stay byte-identical: the
  repository's verification passes with no integrity record regenerated.
- **DL-8** Shared primitives unchanged: `preimage.ts`, `canonical.ts`, `errors.ts`, `strict-json.ts`, `canonical-form.ts`
  and `attestation.ts`. WallPrint behaviour, the shipped artifacts and downstream pins are unchanged.
- **DL-9** No new dependency. Dependencies and `package-lock.json` are unchanged; no native module is added; the Python
  confirmer uses the standard library only.
- **DL-10** Enforcement. An import-graph test computes each layer's static closure, bare specifiers included, compares it
  with the allow-list, checks that the graph has no cycle, and scans L2 for the forbidden globals of DL-2. It runs with
  positive controls: a planted forbidden import and a planted forbidden global must each make it fail.
