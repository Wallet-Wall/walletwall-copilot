# WWIP 0.1 Python confirmer

`confirm.py` is an independent second implementation of the static layers of the WalletWall
Integrity Profile 0.1 (`spec/INTEGRITY_PROFILE.md`). It runs every vector of
`conformance/wwip-vectors-0.1.json` through its own code and compares the result with the
vector's `expected` object.

**Status: experimental, pre-release and unaudited**, like the profile itself. The confirmer is
a cross-check of the vectors and of the reference implementation's static behaviour. It is not
a verifier: apart from reading the vector file it touches no file, and it emits no WWIP result,
receipt or conformance-run object.

## Independence

- Written from the specification text alone. Its author read only `spec/INTEGRITY_PROFILE.md`
  and the vector file, and did not open the reference implementation (`packages/`, `scripts/`).
- The code was complete before any `expected` value was looked at. The first full run passed
  all 179 vectors; the expected values were then read only to see which of the readings below
  the vectors pin.
- Python standard library only (Appendix A, DL-9): `hashlib`, `json` (for printing only), `os`,
  `re`, `sys`. No dependency, no network, no subprocess. The vector file itself is read by the
  confirmer's own strict JSON reader, not by the `json` module.

## Running

```text
python conformance/wwip-python/confirm.py [VECTOR_FILE]
```

`VECTOR_FILE` defaults to `../wwip-vectors-0.1.json` relative to the script. Python 3.8 or
later; the source is pure ASCII and parses under the Python 3.8 grammar. Measured: Python 3.13
on Windows and Python 3.14 on Linux (WSL Ubuntu), both with `-W error`.

Output (standard output):

- one line per failed vector: `FAIL <id>: expected <json> got <json>` (compact JSON, sorted
  member names, ASCII);
- then the summary line: `confirmer: total N passed P failed F`.

An exception while a vector is evaluated counts as a failure (`got` is then
`{"confirmerError": "..."}`), never as a pass.

| Exit | Meaning |
| --- | --- |
| 0 | every vector passed |
| 1 | at least one vector failed |
| 2 | the vector file cannot be read, is larger than 33,554,432 bytes, starts with a BOM, is not strict UTF-8, is not one strict JSON value with nesting at most 16, contains an unpaired surrogate, or does not meet the closed schema of section 15.3 (also: a wrong command line) |

## What is implemented, clause by clause

| Vector kind | Clauses |
| --- | --- |
| vector file | 15.3 classes V1, V3, V4, V5: size bound, TU-1 with nesting bound 16, closed schema at every level, `Hex` = even-length lowercase hex, `repeat` = DecU64 at least 1, ids are `Id` and unique. V0 is the operating system's read; V2 (the pin built into a verifier) does not apply to the confirmer. |
| `L0` | section 7: SHA-512 of the bytes, no transformation |
| `JCS` | TU-1 steps 2 to 4 with nesting bound 16 (any failure `NOT_JSON`); a number or an unpaired surrogate anywhere `NOT_JCS` (TU-1 step 5, TU-4); otherwise RFC 8785 restricted to null, booleans, strings, arrays and objects: no whitespace, members sorted by UTF-16 code units, `"` `\` and U+0000..U+001F escaped (`\b \f \n \r \t`, else `\u00xx` lowercase), every other character raw UTF-8 |
| `MANIFEST` | 9.2 steps 10 to 19 (C2, C3, C3a, C4 to C9) with A-ORDER-1 to A-ORDER-5, A-PTR-1 to A-PTR-5, the RelPath rules of 6.1 and the path-set rules of 6.2; an admitted manifest gives its JCS-WW text and its section 8 identity, SHA-512 of `walletwall.integrity/0.1/manifest`, 0x00, the canonical text |
| `EXPECTATION_ARGUMENT` | EP-3 (lengths in Unicode scalar values) |
| `SUMS_FILE` | E2 (TU-1 steps 2 and 3), E3 (EP-4 reasons in their order), E4 (EP-5; "/" separates, and on `WINDOWS` also "\" in the argument) |
| `PATHREF` | NP-2 class (a) and NP-3 |

The strict JSON reader reports the first problem by text position in one left-to-right pass: a
nesting violation at the opening bracket, a repeated member name (compared after escape
decoding; a `\u` surrogate pair is one character) as soon as the name is complete. An unpaired
surrogate from a `\u` escape is recorded, not a parse error, and refused afterwards (C3a, or
`NOT_JCS` for the `JCS` kind).

## Readings of clauses the text leaves open

Each was decided from the text before any expected value was read.

1. **C9 pointers** (6.2): "the element at i" (NOT_SORTED, DUPLICATE_PATH) and "the element j"
   (CASE_FOLD_COLLISION, PATH_PREFIX_CONFLICT) are read as the array element that holds the
   path: `/files/<i>` (not `/files/<i>/path`), `/sidecarPaths/<i>`, and `/selfPath`.
   *The vectors agree* (`c9-not-sorted`, `c9-duplicate`, `c9-case-fold`, `c9-prefix-conflict`,
   `c9-prefix-conflict-self`).
2. **NP-2 class (a)** "a `Segment` of the RelPath grammar" is read as including every rule of
   6.1 (not `.` or `..`, no leading `-`, no trailing `.`, no reserved stem), not only the ABNF
   line, as NP-7 implies. *The vectors agree* (`pathref-reserved`, `pathref-trailing-dot`).
3. **DecU64 and C8** (3.3, A-ORDER-5): INVALID_DECIMAL when `bytes` fails `0` or
   `[1-9][0-9]{0,19}`; DECIMAL_OUT_OF_RANGE for a value of that form above 18446744073709551615.
   So a 21-digit value is INVALID_DECIMAL. *Not pinned by any vector*
   (`c8-decimal-out-of-range` has 20 digits).
4. **C7 inside wrong-typed slots** (A-ORDER-4): the contents of a value that has the wrong JSON
   type for its slot (an array where a files entry is expected, an object as a sidecar or as
   `subject.kind`) are not inspected, because no schema applies there; such a slot gives
   WRONG_JSON_TYPE at its own pointer, never UNKNOWN_MEMBER or NUMBER_NOT_ALLOWED for something
   inside it. *Not pinned by any vector.*
5. **A-ORDER-5 "evaluated over the whole path"** is read reason-major: each reason is tested
   against every segment before the next reason. *Not pinned*: `c8-path-first-reason`
   (`-a./b c/x...`) gives TRAILING_DOT under both a reason-major and a segment-major reading; a
   path such as `-a/b.` would tell them apart (TRAILING_DOT against LEADING_HYPHEN).
6. **Vector-file value types** (15.3): "every value is a string" is read together with the
   explicit "string or null" of `reason` and `pointer`; `class` and `code` are checked as
   strings, not against the vocabularies of 15.4.
7. **EXPECTATION_ARGUMENT bytes that are not UTF-8** have no defined outcome; the confirmer
   counts such a vector as failed. No vector does this.

## Not covered

Everything that needs a file system or a run: acquisition (C0, C1, E0, E1, V0, V2), scope
enumeration and evaluation, results, receipts, assurance statements, conformance-run objects
and the verifier's exit codes.
