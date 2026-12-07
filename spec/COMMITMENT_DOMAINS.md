# WalletWall commitment-domain registry 0.2 (draft 1)

**Status: draft; experimental, pre-release and unaudited.** This document drafts the commitment-domain registry for the
next version of the WalletWall Integrity Profile (WWIP). It is **not in force**. WWIP 0.1
(`spec/INTEGRITY_PROFILE.md`) is the only published WWIP version, its text is unchanged, and no verifier reads this
registry at run time. The draft becomes part of a WWIP version only when that version is published, which is a separate,
explicit decision. No independent professional cryptographic review has taken place; one is required before any
production adoption, stable supported distribution or production signing.

The key words MUST, MUST NOT, SHOULD and MAY are to be read as in BCP 14 (RFC 2119, RFC 8174) when, and only when, they
appear in capitals. A clause identifier printed in bold marks the one place where that clause is defined.

## 0. Purpose and relationship to WWIP 0.1

WWIP 0.1 section 8 holds a small registry of domain tags and three rules: tags are ASCII without `0x00`, no registered
tag equals or is a prefix of another, and a tag is added only by a new WWIP version. Since then, other WalletWall
projects have defined commitments of their own, and one of them commits to untagged bytes. The registry needs a place
that says who owns which commitment input space, and it needs to say so without changing anything WWIP 0.1 accepted.

This draft:

- carries every tag of the WWIP 0.1 registry unchanged (section 4) and its WallPrint row as delegated namespaces
  (section 3), and changes no tag, status, construction or digest;
- keeps six kinds of commitment apart (section 1), so that a rule about one kind is never read as a rule about another;
- records namespaces and their owners (section 3), including namespaces whose tags another specification governs;
- records reserved prefix families (section 5): leading byte patterns that one owner's untagged record formats use and
  that no other WalletWall-controlled record format may define;
- gives the registry a machine-readable form with a closed schema, a fixed check order and fixed refusal codes
  (section 7), and cross-language vectors (section 8).

**Compatibility.** Every commitment that WWIP 0.1 accepts is computed from the same bytes, under the same tag and the
same algorithm, as before. Nothing here restricts what an L0 fingerprint may be computed over (**CD-12**). A WWIP 0.1
implementation needs no change, and the reference verifier does not import the draft's code.

**Non-claims.** This registry is WalletWall governance. It is not an industry standard, and no standards body or
security firm named in section 10 has reviewed, standardized or endorsed it. It establishes no authenticity,
provenance, freshness or factual validity, defines no keyed construction, signing operation or key, and makes no
post-quantum assurance claim.

## 1. Six kinds of commitment, kept apart

| Class | What keeps two of its commitments apart | Who decides its inputs | Recorded here as |
| --- | --- | --- | --- |
| Registered domain-separated construction | the tag: `UTF-8(tag) || 0x00 || UTF-8(JCS-WW(object))` (WWIP 0.1 section 8) | this registry, tag by tag | a tag in a CLOSED namespace (section 4) |
| Application-owned subregistry | the tag, under a namespace this registry delegates | the owning specification | a DELEGATED namespace (section 3); its tags are not listed here |
| Reserved prefix family | the leading bytes of an untagged format | the family's owner | a family and its assigned members (section 5) |
| Untagged content commitment | nothing: the digest identifies exact bytes and carries no domain | whoever supplies the bytes | not registered; rules CD-12 and CD-13 |
| Standard-mandated hash construction | whatever the external standard or ecosystem fixes | that standard | not registered; rule CD-14 |
| Git object identity | Git's own object header | Git | not registered; rule CD-15 |

- **CD-0** The class of a commitment is fixed by the operation or object version that produces it. No digest value,
  digest length or field value selects a class, no verifier infers a class from how an input begins, and a commitment
  of one class is never reinterpreted as another.

## 2. Tag text and why the construction is unambiguous

- **CD-1 Tag text.** A registered tag, a namespace prefix and an assigned family member are each 1 to 128 bytes, every
  byte from `0x21` to `0x7E` (visible ASCII). `0x00`, every control character, the space and `0x7F` are excluded. Every
  WWIP 0.1 tag meets this rule; it narrows the WWIP 0.1 wording ("ASCII without `0x00`") for tags registered from this
  version on.
- **CD-2 One boundary.** A tag contains no `0x00` (CD-1), and JCS-WW text contains none either: JSON escapes it inside
  strings, and outside strings canonical text holds only JSON's structural characters and the literals `true`, `false`
  and `null` (JCS-WW admits no JSON number). The first `0x00` of a preimage is therefore its only boundary, and the map
  from the pair (tag, canonical text) to the preimage is injective: two preimages are equal only when their tags are
  equal and their canonical texts are equal.
- **CD-3 One canonical text.** JCS-WW gives each admitted value exactly one text, that text reads back as the same
  value, and admission refuses, never repairs, what it does not admit (WWIP 0.1 TU-2, TU-4, I-6). Distinct admitted
  values therefore have distinct texts, and distinct preimages under one tag.
- **CD-4 The tag comes from the version.** The tag is fixed by the object's type and version and is never read from
  the object (WWIP 0.1 A-1, I-2). An implementation MUST refuse to build a preimage under a tag that is not registered
  as ACTIVE for the version it implements.

CD-2 does not depend on tags being prefix-free. Prefix-freedom (CD-8) is kept as a second line: it keeps tags apart
even in a construction that ends a tag with something other than `0x00`, or with nothing.

## 3. Namespaces

A namespace is a tag prefix with one owner.

- **CD-5 Root.** Every namespace prefix begins with `walletwall.`, ends with `/`, and has at least one byte between the
  two.
- **CD-6 Disjoint.** No namespace prefix is a prefix of another. Tags of different namespaces therefore differ inside
  their prefixes, and neither can be a prefix of the other.
- **CD-7 Governance.** A namespace is CLOSED or DELEGATED. Under a CLOSED namespace exactly the tags listed in
  section 4 exist. Under a DELEGATED namespace the owning specification decides the tags, which are tag text (CD-1);
  this registry lists none of them and never uses one. An owner is expected to keep the tags it uses in the
  construction of section 2 prefix-free among themselves (CD-8). This registry does not verify that, and it says
  nothing about other constructions in which an owner uses its labels, such as a signature context. A tag under no
  namespace is unregistered and MUST NOT be used.

| Namespace prefix | Owner | Governance | Defined by |
| --- | --- | --- | --- |
| `walletwall.integrity/` | `WWIP` | CLOSED | `spec/INTEGRITY_PROFILE.md` |
| `walletwall.quantum-lab/` | `QUANTUM_LAB` | DELEGATED | `Wallet-Wall/walletwall-quantum-lab` |
| `walletwall.wallprint.attestation/` | `WALLPRINT` | DELEGATED | `spec/WALLPRINT_ATTESTATIONS.md` |
| `walletwall.wallprint.governance-authorization/` | `WALLPRINT` | DELEGATED | `spec/WALLPRINT_ATTESTATIONS.md` |
| `walletwall.wallprint.trust-checkpoint/` | `WALLPRINT` | DELEGATED | `spec/WALLPRINT_ATTESTATIONS.md` |

The three WallPrint namespaces are the prefixes of the tags WallPrint defines today. The WallPrint row of the WWIP 0.1
registry names the attestation and trust-checkpoint prefixes and adds "WallPrint governance tag"; a further WallPrint
prefix is added here before it is used. The Quantum Lab namespace is new in this draft: it recognizes labels that the
Quantum Lab repository already publishes as that project's own, makes none of them a WWIP tag, and describes none of
the constructions that project uses them in.

## 4. Registered tags

- **CD-8 Prefix-free.** No registered tag equals or is a prefix of another registered tag (the WWIP 0.1 rule).
- **CD-9 Statuses.** ACTIVE tags are used by the version named in "Since". RESERVED tags are held and never used.
- **CD-10 Stable.** A later registry version MAY add a namespace, add a tag, or make a RESERVED tag ACTIVE. It MUST NOT
  remove a tag or a namespace, change a tag's object, or give an assigned family member another meaning. An object made
  under one version is never reinterpreted under another (WWIP 0.1 section 1).

| Tag | Status | Since | Object |
| --- | --- | --- | --- |
| `walletwall.integrity/0.1/manifest` | ACTIVE | 0.1 | manifest 0.1 identity |
| `walletwall.integrity/0.1/merkle-leaf` | RESERVED | 0.1 | -- |
| `walletwall.integrity/0.1/merkle-node` | RESERVED | 0.1 | -- |
| `walletwall.integrity/0.1/statement` | RESERVED | 0.1 | -- |
| `walletwall.integrity/0.1/verification-receipt` | ACTIVE | 0.1 | receipt 0.1 identity |

This draft registers no new tag.

## 5. Reserved prefix families

Some WalletWall record formats are committed to as untagged bytes, and their records begin in a fixed way. A reserved
prefix family records such a beginning, so that the authors of WalletWall's other record formats keep clear of it.

A family is a literal head, a variable part and a literal tail. In this version the only variable part is
DECIMAL_DIGITS: one or more bytes from `0x30` to `0x39`. A **member** of a family is the head, then a digit run, then
the tail. The head never ends with a digit and the tail never begins with one, so a member's digit run is exactly the
digits between them.

| Family | Owner | Head | Variable | Tail | As bytes |
| --- | --- | --- | --- | --- | --- |
| `rv-apd` | `RV_AUTHORIZATION_DESCRIPTOR` | `rv` | DECIMAL_DIGITS | `-apd/` | `72 76`, one or more of `30` to `39`, `2D 61 70 64 2F` |

| Family | Number | Assigned member |
| --- | --- | --- |
| `rv-apd` | 1 | `rv1-apd/` |
| `rv-apd` | 2 | `rv2-apd/` |

The `rv-apd` family belongs to the RV authorization descriptor formats, which are defined outside this repository.
This registry records the reservation and defines nothing else about those formats.

- **CD-11 Family rules.** (a) An assigned member is its family's head, a number and its tail, where the number
  is 1 to 20 decimal digits and does not begin with `0`. (b) A member whose digit run begins with `0`, or is
  longer than 20 digits, belongs to the family and is never assigned. (c) An assigned member is never reassigned.
  (d) The heads of two families are never prefixes of one another, so no byte string begins with members of two
  families. (e) No namespace prefix begins with a member of a family or is a proper prefix of one. Every tag lies
  under a namespace, so no registered or delegated tag does either. Because every namespace begins with `walletwall.`
  (CD-5) and the `rv-apd` members begin with `rv`, no preimage that the construction of section 2 builds under a
  registered or delegated tag can begin with an `rv-apd` member: its first byte is `0x77`, theirs is `0x72`.
- **CD-12 Untagged content is not restricted.** A reserved family places no restriction on what may be fingerprinted.
  An L0 fingerprint (WWIP 0.1 section 7) is computed over any file exactly as before, whatever its first bytes, and no
  verifier output changes.
- **CD-13 What the reservation governs.** The reservation binds the authors of WalletWall-controlled record formats:
  formats that define what a record looks like. Records that begin with a member of a family are for that family's
  owner to define. No other WalletWall-controlled record format may define records that begin with a member; a format
  whose grammar does not already exclude it MUST refuse such a record when the record is created. The relation of
  section 5.1 is that creation-time check. It is never a verifier's test of what an input is (CD-0), and it does not
  bind commitments that take whatever bytes they are given, such as an L0 fingerprint or a manifest entry (CD-12).

**What the reservation is not.** It is a governance rule over formats WalletWall defines. It is not a property of
SHA-512 and it does not make the family's inputs mathematically disjoint from other inputs of an untagged hash:
anyone can write a file that begins with `rv2-apd/`, and its L0 digest is then the digest of those bytes and nothing
more. Checking today's artifacts for the prefix shows what those artifacts contain; it does not show that no later
input, and no input held elsewhere, begins with it. Separation that holds against arbitrary inputs needs a tagged
construction (section 2), and even a tag separates only commitments made with that construction: the L0 fingerprint of
a file that holds `tag || 0x00 || text` equals that L1 identity. That is why the class of a commitment comes from the
operation that made it (CD-0), and why an untagged digest MUST NOT be signed directly (WWIP 0.1 section 7).

### 5.1 The relation of a byte string to a family

For a byte string B and a family with head H and tail T:

| Relation | Defined as |
| --- | --- |
| MEMBER | B begins with a member: H, then one or more digit bytes, then T. The **number** is that digit run, the longest run of digit bytes after H. It is any digit run; only one that CD-11 (a) admits can be assigned |
| PARTIAL | B is a proper prefix of some member: B is a proper prefix of H; or B is H followed only by digit bytes (possibly none); or B is H, one or more digit bytes, and a non-empty proper prefix of T |
| NONE | otherwise |

The **classification** of B against the registry is MEMBER, with the family and number, when B is MEMBER of some
family (CD-11 (d) makes that family unique); otherwise PARTIAL when B is PARTIAL of some family; otherwise NONE. A
MEMBER result also carries the **assignment**: NEVER_ASSIGNABLE when the digit run begins with `0` or is longer than
20 digits; otherwise ASSIGNED when that family lists a member whose `number` is exactly the digit run; otherwise
UNASSIGNED.

PARTIAL depends on what B is. When B is a complete record, PARTIAL means that the record does not begin with a member.
A tool that checks records as it creates them may read only the beginning of a large one: when B is such a leading
window, PARTIAL means that the window is too short to tell, and the tool reads more. A digit run has no length bound,
so no fixed window always decides: a window that is the head and digits only stays PARTIAL however long it is. A tool
that must stop at a bound leaves such a record undecided; it does not report NONE. Classification reads each byte at
most once per family.

## 6. Classes this registry does not register

- **CD-14 Standard-mandated constructions.** Where an external standard or ecosystem fixes a hash construction, that
  construction is used exactly as specified, under its own name, and is never relabelled, converted or wrapped as a
  WWIP commitment (WWIP 0.1 A-5).
- **CD-15 Git object identities.** A Git commit, tree or blob id says which object a record came from. It is a
  provenance pointer. It is never used as a WWIP integrity commitment, and a SHA-512 commitment is added where
  integrity is needed.
- **CD-16 Default algorithm.** SHA-512 stays the default for WalletWall-controlled content commitments. An algorithm is
  admitted per object version, never negotiated and never selected by a field (WWIP 0.1 A-1 to A-6), so there is no
  path by which a commitment is read under a weaker algorithm than its version names.

## 7. Machine-readable form

The registry's machine-readable form is `conformance/wwip-domains/registry-0.2-draft.json`. The tables of sections 3
to 5 and that file say the same thing, and a test fails when they differ. (The Object column of section 4 explains a
tag and has no counterpart in the file.)

### 7.1 Schema (closed: no other member is admitted at any level; every member is required)

```text
Registry  = { "type": "walletwall.integrity.commitment-domain-registry",
              "registryVersion": "0.2-draft.1",
              "namespaces": [ Namespace, ... ],                ; 1 to 64
              "tags": [ Tag, ... ],                            ; 0 to 256
              "reservedPrefixFamilies": [ Family, ... ] }      ; 0 to 16
Namespace = { "prefix": TagText, "owner": OwnerId, "governance": "CLOSED" / "DELEGATED", "definedBy": Ref }
Tag       = { "tag": TagText, "status": "ACTIVE" / "RESERVED", "since": VersionText }
Family    = { "id": Id, "owner": OwnerId, "head": Literal, "variable": "DECIMAL_DIGITS", "tail": Literal,
              "assigned": [ Member, ... ] }                    ; 0 to 64
Member    = { "number": MemberNumber, "prefix": TagText }
```

| Name | Grammar |
| --- | --- |
| `TagText` | 1 to 128 characters, each from U+0021 to U+007E |
| `OwnerId` | `[A-Z][A-Z0-9_]{1,39}` |
| `Ref` | 1 to 128 characters, each from U+0020 to U+007E |
| `VersionText` | `[0-9A-Za-z][0-9A-Za-z.+-]{0,63}` (WWIP 0.1 section 3.3) |
| `Id` | `[a-z0-9][a-z0-9._-]{2,127}` (WWIP 0.1 section 3.3) |
| `Literal` | 1 to 32 characters, each from U+0021 to U+007E; a `head` does not end, and a `tail` does not begin, with a character from `0` to `9` |
| `MemberNumber` | `[1-9][0-9]{0,19}` |

The file contains no JSON number: every scalar is a string. Nesting is at most 5 (the root object, a list, an entry,
the `assigned` list, a member).

### 7.2 Admission (deterministic; exactly one refusal is reported)

The checks run in this order, and the first failing check is the only one reported. `pointer` is a JSON Pointer
(RFC 6901) built from member names and decimal indices, or null. No refusal repeats an input value.

| # | Check | Code on failure | Pointer |
| --- | --- | --- | --- |
| 1 | the text is at most 262,144 bytes | REGISTRY_TOO_LARGE | null |
| 2 | the text does not begin with EF BB BF; strict UTF-8 (WWIP 0.1 TU-1 steps 2 and 3) | BOM_NOT_ALLOWED; INVALID_UTF8 | null |
| 3 | one strict JSON value with nesting bound 5, the first problem by text position; then no unpaired surrogate (TU-1 steps 4 and 5) | JSON_SYNTAX; DUPLICATE_MEMBER; NESTING_TOO_DEEP; LONE_SURROGATE | null |
| 4 | selector: the value is an object; `type` is present and is the literal above; `registryVersion` is present and is the literal above | NOT_AN_OBJECT; WRONG_TYPE; UNSUPPORTED_VERSION | ""; `/type`; `/registryVersion` |
| 5 | the closed schema, the grammars and the counts of section 7.1 | MALFORMED | null |
| 6 | the semantic checks below | as listed | as listed |

Check 3 reads WWIP 0.1 TU-1 steps 4 and 5 as follows. Nesting counts containers: the root object or array is level 1,
and a container that would be at level 6 is refused where it opens. A repeated member name is refused where the
repeated name ends, before its value is read. Names are compared after escapes are decoded, so an escaped surrogate
pair is the same character as its unescaped form. An unpaired surrogate, in a member name or in a string value, is
reported only when step 4 finds no problem: a text that also repeats a name, nests too deeply or breaks the grammar is
refused for that.

Check 4 fails for a member that is absent or is not exactly that string (a JSON number, for instance).

Semantic checks are code-major: the codes are tried in the listed order, and for each code the registry is traversed
in the order `namespaces` by index, then `tags` by index, then `reservedPrefixFamilies` by index, each family followed
by its `assigned` members by index. The first occurrence of the first code that occurs anywhere is reported.

| Code | Defined as | Pointer |
| --- | --- | --- |
| NOT_SORTED | an element that is not strictly greater than the element before it: `namespaces` by the bytes of `prefix`, `tags` by the bytes of `tag`, `reservedPrefixFamilies` by the bytes of `id`, `assigned` by the numeric value of `number`, compared exactly (a number can exceed 64 bits). Equal neighbours are not sorted, so every list is duplicate-free | the later element: `/namespaces/i`, `/tags/i`, `/reservedPrefixFamilies/i` or `/reservedPrefixFamilies/i/assigned/j` |
| NAMESPACE_ROOT | a namespace prefix that does not begin with `walletwall.`, does not end with `/`, or has no byte between the two (CD-5) | `/namespaces/i` |
| NAMESPACE_OVERLAP | a namespace prefix of which an earlier namespace prefix is a prefix (CD-6) | the later element, `/namespaces/i` |
| TAG_OUTSIDE_NAMESPACE | a tag of which no namespace prefix is a proper prefix (CD-7) | `/tags/i` |
| TAG_IN_DELEGATED_NAMESPACE | a tag under a DELEGATED namespace (CD-7) | `/tags/i` |
| TAG_PREFIX_CONFLICT | a tag of which an earlier tag is a prefix (CD-8) | the later element, `/tags/i` |
| FAMILY_OVERLAP | a family whose head is a prefix of an earlier family's head, or has an earlier family's head as a prefix (CD-11 (d)) | the later element, `/reservedPrefixFamilies/i` |
| ASSIGNMENT_MISMATCH | a member whose `prefix` is not the family's `head`, the member's `number` and the family's `tail` (CD-11 (a)) | `/reservedPrefixFamilies/i/assigned/j` |
| RESERVED_FAMILY_CONFLICT | a namespace prefix whose relation to some family is MEMBER or PARTIAL (CD-11 (e)). A tag needs no check of its own: by this point it lies under a namespace, and a tag related to a family has a namespace related to it | `/namespaces/i` |

"Bytes" means the bytes of the ASCII text, compared as unsigned values, a shorter string before any string it is a
prefix of. A sorted list therefore puts a prefix before its extensions, which is why NAMESPACE_OVERLAP and
TAG_PREFIX_CONFLICT need to look only at earlier elements. Families are sorted by `id`, not by `head`, so
FAMILY_OVERLAP compares both ways.

An implementation MUST refuse a registry whose `registryVersion` it does not implement, and MUST NOT read it under
another version.

### 7.3 Checking a tag against the registry

For a byte string offered as a tag:

| Status | Defined as | `owner` |
| --- | --- | --- |
| MALFORMED_TAG | the bytes are not `TagText` | null |
| REGISTERED_ACTIVE, REGISTERED_RESERVED | the bytes equal a listed tag with that status | its namespace's owner |
| DELEGATED | a DELEGATED namespace prefix is a proper prefix of the bytes | that namespace's owner |
| UNREGISTERED | anything else, including an unlisted tag under a CLOSED namespace | null |

DELEGATED says who decides whether the tag exists. It does not say that anyone has defined it.

## 8. Vectors and implementations

`conformance/wwip-domains/vectors-0.2-draft.json` holds cross-language vectors. Its text is at most 1,048,576 bytes and
is read by checks 2 and 3 of section 7.2 with nesting bound 4; its schema is closed. A harness refuses a vector file
that fails any of these, in its own words: the refusal codes of section 7.2 belong to registries. `Hex` is lowercase
hexadecimal of an even number of digits, possibly empty, holding exact bytes, and `Hex512` is exactly 128 such digits.
`Code` is a refusal code of section 7.2, `Status` a status of section 7.3, `Assignment` an assignment of section 5.1,
and `digits` is one or more characters from `0` to `9`:

```text
VectorFile = { "type": "walletwall.integrity.commitment-domain-vectors", "vectorsVersion": "0.2-draft.1",
               "registryVersion": "0.2-draft.1", "registrySha512": Hex512,
               "vectors": [ Vector, ... ] }                                      ; at least one vector; ids unique
Vector     = { "id": Id, "kind": "REGISTRY" / "TAG" / "LEADING", "input": Input, "expected": ... }
REGISTRY   : input { "hex": Hex }
             expected { "verdict": "VALID" } or { "verdict": "REFUSED", "code": Code, "pointer": string or null }
             section 7.2 over the bytes
TAG        : input { "hex": Hex } or { "hex": Hex, "registry": Hex }
             expected { "status": Status, "owner": string or null }
             section 7.3 over the bytes
LEADING    : input { "hex": Hex } or { "hex": Hex, "registry": Hex }
             expected { "relation": "MEMBER", "family": Id, "number": digits, "assignment": Assignment }
             or { "relation": "PARTIAL" } or { "relation": "NONE" }
             section 5.1 over the bytes
```

A TAG or LEADING vector is evaluated against the shipped registry file, unless its input has a `registry` member:
then it is evaluated against the registry those bytes hold, which section 7.2 must admit (a vector whose `registry` is
refused fails). Such vectors exercise rules that the shipped registry, with its one family, cannot.

`registrySha512` is the SHA-512 of the shipped registry file that the other TAG and LEADING expectations were written
against. A harness runs the vectors only with a registry file that has this SHA-512, so a changed registry is reported
as a changed registry and not as a set of failing vectors. The registry size limit has no vector, because of its size;
each implementation tests it on its own.

Two implementations run them: the TypeScript module `packages/evidence-integrity/src/core/domains.ts` and the Python
script `conformance/wwip-domains/confirm_domains.py` (standard library only). Refusal expectations are written by hand.
Neither implementation is part of the WWIP 0.1 verifier.

## 9. Formats in this repository, by class (informative)

| Format | Class | Algorithm | Why it cannot be mistaken for another row |
| --- | --- | --- | --- |
| WWIP 0.1 manifest and receipt identities | registered domain-separated construction | SHA-512 | the tag (section 4) |
| WallPrint attestation, checkpoint and governance statements | application-owned subregistry | per `spec/WALLPRINT_ATTESTATIONS.md` | the tag, under a WallPrint namespace (section 3) |
| WWIP 0.1 raw file fingerprint (L0) | untagged content commitment | SHA-512 | it is not separated: it identifies bytes only |
| release-integrity records under `security/` (policy version 1) | untagged content commitment | SHA-512 | the record's fixed path and role in `security/integrity-policy.json` |
| WWEP 0.1 `evidenceDigest` and WallPrint record digests | untagged content commitment over canonical JSON text, bound to the protocol version | SHA-256 | the protocol version that defines the field |
| `security/mcpb.sha256` | standard-mandated (the MCP Registry file digest field) | SHA-256 | the upstream field it fills |
| `package-lock.json` integrity values | standard-mandated (the package manager's integrity format) | as the lockfile records, SHA-512 today | the lockfile format |
| Git commit and object ids cited in release and provenance notes | Git object identity | Git's | they are pointers, never compared as WWIP digests |

## 10. External grounding (informative)

These sources informed the rules. Citing them claims no conformance to them beyond what is stated, and none of their
authors has reviewed, standardized, certified or endorsed this registry.

| Source | What it informed |
| --- | --- |
| NIST FIPS 180-4 (Secure Hash Standard) | SHA-512 as specified, with no customization input of its own, so separation has to live in the message (section 2). It derives the SHA-512/t initial values separately, which keeps truncated variants apart from SHA-512 itself. This registry defines no keyed use of a hash |
| NIST SP 800-185 (cSHAKE, KMAC, TupleHash, ParallelHash; a revision is in public draft) | function names, customization strings and the unambiguous encoding of several inputs as the model for domain separation. WWIP uses SHA-512, not these functions, so CD-1 and CD-2 state the conditions under which a separator-based encoding is unambiguous |
| RFC 8785 (JSON Canonicalization Scheme) | one canonical text per value (CD-3); WWIP restricts it further (JCS-WW) |
| NIST FIPS 204 and FIPS 205 | fixed context and domain bytes inside the signed message as standard practice; the digest-strength condition WWIP 0.1 section 19 cites for any later attestation |
| NIST CSWP 39 (Considerations for Achieving Crypto Agility) and NIST IR 8547 (Transition to Post-Quantum Cryptography Standards) | crypto agility as the ability to replace an algorithm while existing objects keep working. Here that is an algorithm bound to an object version and replaced only by a new version (CD-16); binding it that way, with no negotiation, is this registry's choice and not a recommendation taken from either document. Transition dates are planning benchmarks only (WWIP 0.1 section 18) |
| NSA CNSA 2.0 (algorithm suite and its FAQ) | SHA-384 or SHA-512 as the hash functions that suite names for every classification level; the SHA-512 default (CD-16) is consistent with it, and this registry claims no conformance to the suite |
| Trail of Bits, "'YOLO' is not a valid hash construction" (2024) | inputs joined by a separator are ambiguous when an input can contain the separator; an unambiguous encoding is not automatically a unique one (CD-1 to CD-3) |
| zkSecurity, "Fiat-Shamir Bugs: How One Missing Line Breaks a Proof System" (2026), and its public report on SnarkVM ECDSA and serialization instructions (2025) | lost boundaries, encodings that are not injective, ignored trailing bytes and missing domain separation as recurring causes of real defects (CD-2, CD-3, CD-4; refusal instead of repair) |
| Symbolic Software, "Two WalletConnect Sign-In Bugs, Found with Verifpal" (2026), "Even More Bugs in CE Labs' libcrux: ML-DSA" (2026) and "On the Promises of 'High-Assurance' Cryptography" (2026) | a check rebuilt from an object's own contents does not bind it to what was asked for (CD-4); encodings with more than one accepted form (CD-3) |

## 11. Open before this draft can become part of a WWIP version

- an explicit decision to publish a WWIP version that includes this registry, and independent professional review;
- confirmation that the Quantum Lab namespace is recognized as written in section 3;
- whether a delegated owner's tags must be prefix-free by rule, and who checks it (CD-7 states an expectation only);
- whether the next WWIP version states CD-4 as verifier behaviour, and CD-13 as the behaviour of tools that create
  records, or leaves both, as here, to implementers and format authors.
