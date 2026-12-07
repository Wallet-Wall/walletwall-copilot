# Commitment-domain registry draft: machine-readable form, vectors and a second implementation

**Status: draft; experimental, pre-release and unaudited.** The files here belong to the commitment-domain registry
draft specified in [`spec/COMMITMENT_DOMAINS.md`](../../spec/COMMITMENT_DOMAINS.md). The draft is not in force: WWIP 0.1
(`spec/INTEGRITY_PROFILE.md`) is the only published WWIP version, and the WWIP 0.1 verifier reads none of these files.
No independent professional cryptographic review has taken place.

| File | What it is |
| --- | --- |
| `registry-0.2-draft.json` | the registry in machine-readable form (the document's sections 3 to 5): namespaces and their owners, the registered tags, the reserved prefix families and their assigned members |
| `vectors-0.2-draft.json` | cross-language vectors: registries that are admitted or refused with a fixed code and pointer, tags checked against the registry, and byte strings classified against the reserved families |
| `confirm_domains.py` | a second implementation of the document's sections 5.1, 7 and 8, in Python (standard library only) |

The TypeScript implementation is `packages/evidence-integrity/src/core/domains.ts`. It pins the SHA-512 of the registry
file and of the vector file, and the vector file names the registry file it was written against (`registrySha512`).
All three digests are over the files' exact bytes, which this repository's attributes keep with LF line endings on
every platform; `packages/evidence-integrity/test/domains.test.ts` runs both implementations
(`npm run verify:wwip`). The vector file is generated from hand-written cases by
`packages/evidence-integrity/test/support/domain-vectors.ts`; expectations are written by hand, and the generator stops
when the TypeScript module disagrees with one.

## Confirming the registry and the vectors

The script below confirms the registry file and the vectors. It does not check another repository's tags or records:
a consumer reads the registry file and applies the document's sections 5.1 and 7.3 in its own code, and the vectors
tell it whether that code reads the document the same way.

```text
python conformance/wwip-domains/confirm_domains.py [REGISTRY_FILE [VECTOR_FILE]]
```

It prints `registry: VALID sha512 <hex>` for an admitted registry, one `FAIL <id>: ...` line for each vector that does
not give its expected result, and a summary line `domains-confirmer: total N passed P failed F`.

| Exit | Meaning |
| --- | --- |
| 0 | the registry is admitted and every vector passed |
| 1 | at least one vector failed |
| 2 | the registry is refused or unreadable, the vector file is unreadable, does not meet its schema or names another registry file (`registrySha512`), or the command line is wrong |

## Using the registry from another repository

What a consumer does with the registry:

- **A tag.** Use a tag only when it is registered ACTIVE, or lies under a namespace delegated to the consumer's own
  specification. A tag in no namespace is unregistered (the document's section 7.3).
- **An untagged format.** A format whose records are committed to as plain bytes checks that none of its records
  begins with a member of a reserved family it does not own (section 5.1). That check is the format author's; no
  verifier refuses a file for how it begins, and an L0 fingerprint is computed over any file as before.

## What these files do not establish

The registry is a governance record. Passing vectors show that two implementations read the document the same way on
these inputs; they do not show that the document is right, that either implementation is free of defects, or that no
input anywhere begins with a reserved prefix. The Python script and the TypeScript module were written in separate
sessions of the same project, the script from the document without reading the module: that is a second
implementation, not an independent review. Nothing here establishes authenticity or provenance.
