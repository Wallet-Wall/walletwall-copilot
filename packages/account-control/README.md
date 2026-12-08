# Account-control reader

**Status: experimental, pre-release and unaudited.** A proof of concept. It is not a stable or supported release, it is
not published as a package (there is no `package.json` here on purpose), nothing in production depends on it, and it is
not part of the shipped MCP bundle or plugin. No independent professional review has taken place.

## What it does

Given chain readings that you take yourself, it reports who controls an account and for how many of the signers its
rule requires the account state implies that a signature by their key is already on chain:

- the account's **control structure**: its signers, the rule that combines them (for example 2 of 3), and the other
  control paths it has (modules, guards, a fallback handler, an EIP-7702 delegate);
- for each signer, a **status inferred from that signer's code and transaction count**. No signature is read;
- one classification, `SIGNER_KEY_EXPOSURE`, with two values: `THRESHOLD_MET_BY_INFERRED_EXPOSURE` or
  `NOT_ESTABLISHED`.

A secp256k1 public key can be recovered from any signature made with it. A party able to derive a private key from a
public key (the report names this assumption as `ADVERSARY_DERIVES_SECP256K1_PRIVATE_KEY_FROM_PUBLIC_KEY` and makes no
claim about whether or when such a party exists) could sign for every signer whose key has signed on chain. When the
signers for which the state implies that reach the rule, the rule no longer stands between that party and the
account's signer path.

It does not hold a key, sign, build or send a transaction, open a network connection, or take an endpoint address or a
credential. It never replaces the account, its wallet or its provider: it reads their public state.

It is for assessing an account you control, or one you have been asked to assess, from readings you take yourself. It
takes one account per run. It has no list or bulk mode, keeps nothing between runs, ranks nothing and publishes
nothing.

## How it runs: choose a block, plan, read, assess

The tool never contacts a node. It writes the questions; you ask them with your own tool at a node you chose (your own,
or your provider's under your own account); it reads the answers.

Choose a block the chain has finalized and note its number and its hash. Then:

```text
node scripts/account-control.ts plan --chain 1 --account 0x... --block 21000000 --block-hash 0x... > account.request.json
curl -s -H "content-type: application/json" --data-binary @account.request.json "$YOUR_NODE" -o account.response.json

node scripts/account-control.ts plan --chain 1 --account 0x... --block 21000000 --block-hash 0x... --account-responses account.response.json > signers.request.json
curl -s -H "content-type: application/json" --data-binary @signers.request.json "$YOUR_NODE" -o signers.response.json

node scripts/account-control.ts assess --chain 1 --account 0x... --block 21000000 --block-hash 0x... --account-responses account.response.json --signer-responses signers.response.json --json
```

Each request file is one JSON-RPC 2.0 batch. A plan contains six read methods and no other (`eth_chainId`,
`eth_getBlockByNumber`, `eth_getCode`, `eth_getStorageAt`, `eth_getTransactionCount`, `eth_call`), and a call object
carries a target and call data and nothing else. `assess` rebuilds both plans itself and matches the answers by id; it
never takes the questions from the file that holds the answers. An answer carries nothing of its question but the id,
so every id names what was asked (`<chain>/<block>/<address>/<reading>`): answers taken for another chain, block,
account or signer are refused, not read as answers to this plan. Save the answer bytes as received: a byte order mark,
a second answer for one id or an id outside the plan refuses the file. `--expect-singleton` takes the implementation
address you expect a Safe account to delegate to; an expectation that does not hold is never passed over.

### Which block the answers are about

- **With `--block-hash` (preferred).** Every state read names the block by its hash and asks the node to refuse a
  block that is not on its canonical chain (EIP-1898, `requireCanonical`). The node then answers about that one block
  or with an error, whatever its chain does between or within the two batches, so every state answer is about the same
  block. The report says `blockPinning: BLOCK_HASH`.
- **Without it.** A state read names the block by number, and the node answers about whichever block it has at that
  height when each request arrives. If its chain reorganizes meanwhile, answers of one plan can come from different
  blocks. The report says `blockPinning: BLOCK_NUMBER` and carries `STATE_READS_PINNED_BY_NUMBER`.
- A node that does not answer hash-pinned reads returns errors for them. Those are readings without a value: the
  report says the structure was not read. Nothing falls back to reading by number by itself; run again without
  `--block-hash` if you accept that limitation.

In both forms each stage also reads the block's header by number, and the first stage asks which block the node
reports as finalized. A header whose hash is not the one you gave, two stages whose headers differ, or a finalized
block at the same height with another hash refuses the files. These checks show which block the node had at that height
at the moment it answered; only the hash on each state read ties the state answers to it.

Exit codes: 0 a report or a plan was written to standard output (read `assessment.value`; exit 0 does not say what the
report found), 2 the inputs were refused, 66 a named file could not be read, 64 usage, 70 internal error, 73 output
failed. The output is the tool's only product, so 73 also covers a run whose output would be discarded: when standard
output is closed or is the null device the tool does nothing and says so on standard error. Send the output to a
file or a pipe.

## What a report means

| Member | Meaning |
| --- | --- |
| `subject.blockPinning` | `BLOCK_HASH` or `BLOCK_NUMBER`: how the state reads named their block |
| `structure.kind` | `THRESHOLD_SIGNERS`, `NO_CODE`, `DELEGATED`, `UNRECOGNIZED_CONTRACT` or `NOT_READ`. `NO_CODE` and `DELEGATED` say what the address is, not who holds it |
| `structure.signers[].keyStatus` | `EXPOSURE_INFERRED_FROM_STATE`, `TRANSACTION_COUNT_ZERO`, `CONTRACT_SIGNER`, `NOT_INFERRED` or `NOT_READ` |
| `structure.signers[].basis` | the state the inference rests on: `TRANSACTION_COUNT_ABOVE_ZERO` or `EIP7702_DELEGATION` |
| `structure.otherPaths` | modules, guards, a fallback handler, a delegate: listed, never analysed |
| `assessment.evidence` | always `ACCOUNT_STATE_INFERENCE`: every status rests on account state, and no signature was read |
| `assessment.value` | `THRESHOLD_MET_BY_INFERRED_EXPOSURE` when, for at least the required number of signers, the state implies a signature by their key on chain; otherwise `NOT_ESTABLISHED` |
| `assessment.limitations` | closed codes saying why the answer is weaker than it might look |
| `assessment.doesNotEstablish` | fixed statements every report carries |
| `readings` | how each reading ended: `VALUE`, `NO_RESULT` or `ERROR` |

### Inference from state, not evidence of a signature

The reader reads account state: code and a transaction count. It does not read a transaction or a signature, and it
does not see a key. `EXPOSURE_INFERRED_FROM_STATE` is therefore a conditional statement: *if* a key controls the
address, then a signature by that key is on chain. Evidence that a signature was actually read, for example from the
transaction that carries it, is a different and stronger class of evidence. This reader never reports it
(`N_DIRECT_SIGNATURE_EVIDENCE`), and its values are named so that the two are not confused: nothing here says that a
signature was observed or that a key exists.

There is no favourable value, on purpose. The state can imply that a key has signed. It cannot show that a key has
not: a signer with a transaction count of zero may have signed inside someone else's transaction (the usual way an
owner approves a multisignature transaction), on another chain, or off chain. `NOT_ESTABLISHED` therefore never means
"unexposed", and a reading without a value is never read as zero.

No report establishes any of these, and every report says so:

| Identifier | What is not established |
| --- | --- |
| `N_TRANSPORT_FIDELITY` | that the node answered truthfully. The readings are yours; the tool verifies no proof against consensus (`TRANSPORT_FIDELITY_NOT_VERIFIED` is always attached, as in `spec/EVIDENCE_PROFILE.md`) |
| `N_DIRECT_SIGNATURE_EVIDENCE` | that a signature by any signer was read. None is; every status is an inference from account state |
| `N_SIGNER_KEY_EXISTS` | that a key controls an address without code at all (see the key rule below) |
| `N_ABSENCE_OF_EXPOSURE` | that a key for which nothing was inferred here is unexposed |
| `N_ADVERSARY_CAPABILITY` | that a party able to derive private keys exists, or when one might |
| `N_GENUINE_IMPLEMENTATION` | which code the account runs. Answering an interface consistently is not proof of the implementation behind it |
| `N_OTHER_CONTROL_PATHS` | what a module, guard, fallback handler or delegate can do. A module can act without the signers; a guard can block them |
| `N_ASSET_OR_VALUE` | anything about balances or value |
| `N_SIGNER_IDENTITY` | who holds a signer's key |

### The key rule, and where it is defined

On Ethereum (chain id 1) and its test networks Sepolia, Holesky and Hoodi, the transaction count of an address that a
secp256k1 key controls rises only through a transaction or an EIP-7702 authorization signed with that key. So for such
an address a count above zero (`TRANSACTION_COUNT_ABOVE_ZERO`) implies that a signature by that key is on chain, and
so does code that is an EIP-7702 delegation (`EIP7702_DELEGATION`), which only a signed authorization can set. This
follows the protocol rules in force when this was written; a later change to them needs the rule reviewed. Chains that
admit unsigned system or deposit transactions break that inference. On every other chain the structure is still read,
a signer without contract code is `NOT_INFERRED`, and the classification is `NOT_ESTABLISHED` with
`KEY_RULE_NOT_DEFINED_FOR_CHAIN`.

The readings cannot show that a key controls an address at all. An address left by a contract creation that stored no
code has no code, a count of at least one and no key; an address nothing has been deployed to yet has no code and a
count of zero. Every report whose answer rests on an address without code therefore carries `KEY_EXISTENCE_ASSUMED`.
Read as a key, the first case errs towards reporting exposure; such an address cannot sign, so a rule that counts on
it is weaker than it looks in another way. Readings that cannot both be true (a delegation on an address whose count
is zero, a count above the protocol's maximum) are `NOT_READ`.

### Adapters

| Adapter | Recognizes | Signers and rule |
| --- | --- | --- |
| `address` | an address without code, or with an EIP-7702 delegation | the address itself as one presumed signer, 1 of 1 |
| `safe` | a contract that answers `getOwners()`, `getThreshold()` and `VERSION()` consistently | its owners and threshold; up to 50 modules, guard, module guard and fallback handler from their storage slots |

Both produce the same neutral structure, and the classification reads only that structure. Another account type is
another adapter; nothing in the classification changes. The `safe` adapter uses the public read interface of the Safe
smart account, a third-party open-source project. No code of that project is copied here and WalletWall is not
affiliated with it. Nested structures are not followed: a signer that is itself a contract is `CONTRACT_SIGNER` and is
never counted.

## Keeping a report as portable evidence

The two request files, the two answer files and the report are a complete record: anyone can rebuild the requests,
ask them again at the same block and compare. [`examples/safe-2-of-3/`](examples/safe-2-of-3/) is such a record for a
synthetic account, declared by a WWIP 0.1 manifest, so the offline verifier of this repository checks it like any
other package ([`conformance/wwip-interop/INTEGRATION.md`](../../conformance/wwip-interop/INTEGRATION.md)):

```text
node scripts/evidence-verify.ts check --manifest packages/account-control/examples/safe-2-of-3/MANIFEST.wwip.json --root packages/account-control/examples/safe-2-of-3 --expect-manifest <identity you hold elsewhere>
```

That check establishes integrity relative to an identity you already hold. It does not make the readings true.

## Layout and tests

`src/core/` is pure: `vocabulary.ts`, `abi.ts` (strict decoding), `plan.ts`, `read.ts` (admission and the two
adapters) and `assess.ts` (classification, report, command line). Its own modules import the shared `canonicalize` and
strict JSON reader and no Node.js module. `scripts/account-control.ts` adds file reading and the exit code. The reader
computes no digest; the selector and slot constants are recomputed in the tests by an independent Keccak-256.

`npm run verify:account-control` runs `test/reader.test.ts` (T-AC) and `test/boundary.test.ts` (T-ACB). Every address,
hash and amount in the tests and in the example is synthetic.
