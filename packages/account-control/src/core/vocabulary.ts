/**
 * Closed vocabularies, constants and limits of the account-control reader. Experimental, pre-release and unaudited.
 *
 * The reader answers one question from readings its caller supplies: which signers control an account, what rule
 * combines them, and for how many of them account state implies that a signature by their key is on chain. It reads no
 * signature and cannot show that a key controls an address at all. It holds no key, opens
 * no connection, and never says that a key is unexposed: a key not observed here may be revealed somewhere this
 * evidence does not look. Pure.
 */

export const TOOL = { name: "walletwall-account-control", version: "0.1.0" } as const;
export const REPORT_TYPE = "walletwall.account-control.report";
export const REPORT_VERSION = "1";

export const DESIGNATION =
  "Experimental, pre-release and unaudited: a reader of caller-supplied chain readings, not a stable or supported release; no independent professional review has taken place.";

/** Fixed limits. A reading over a limit is refused or not read; nothing is truncated to fit. */
export const LIMITS = { responseBytes: 4194304, jsonDepth: 12, signers: 256, modulePage: 50, hexChars: 262144, versionBytes: 32 } as const;

/**
 * The only JSON-RPC methods a plan contains. Each reads chain state at a named block. None submits a transaction,
 * signs, estimates on behalf of a sender or changes anything; a call object carries `to` and `data` and nothing else.
 */
export const READ_METHODS = ["eth_chainId", "eth_getBlockByNumber", "eth_getCode", "eth_getStorageAt", "eth_getTransactionCount", "eth_call"] as const;
export type ReadMethod = (typeof READ_METHODS)[number];

/**
 * Function selectors of the read interface a Safe account answers, with the signature each is the first four bytes
 * of the Keccak-256 of. The tests recompute every one from its signature with an independent implementation.
 */
export const SELECTORS = {
  "getOwners()": "0xa0e67e2b",
  "getThreshold()": "0xe75235b8",
  "VERSION()": "0xffa1ad74",
  "getModulesPaginated(address,uint256)": "0xcc2f8452",
} as const;

/** Storage slots a Safe account keeps outside its declared layout, with the text each is the Keccak-256 of. */
export const SLOTS = {
  "guard_manager.guard.address": "0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8",
  "module_manager.module_guard.address": "0xb104e0b93118902c651344349b610029d694cfdec91c589c91ebafbcd0289947",
  "fallback_manager.handler.address": "0x6c9a6c4a39284e37ed1cf53d337577d14212a4870fb976a4366c693b939918d5",
} as const;

/** Slot 0 of a Safe proxy holds the address of the implementation it delegates to. */
export const SINGLETON_SLOT = "0x0";

/** The list head and end marker of a Safe's owner and module lists. Never a signer or a module. */
export const SENTINEL = "0x0000000000000000000000000000000000000001";
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** EIP-7702: a delegated account's code is exactly these three bytes followed by the 20-byte delegate address. */
export const DELEGATION_PREFIX = "ef0100";
export const DELEGATION_CODE_BYTES = 23;

/** The largest transaction count an account can have (EIP-2681). A reading above it is not a reading. */
export const MAX_TRANSACTION_COUNT = 18446744073709551615n;

/**
 * Chains on which the key rule is defined: there, the transaction count of an address that a secp256k1 key controls
 * rises only through a transaction or an EIP-7702 authorization signed with that key, so for such an address a count
 * above zero means a signature by that key is on chain. Chains with unsigned system or deposit transactions break that inference, so
 * elsewhere the structure is still read and no key status is inferred. Ethereum, Sepolia, Holesky, Hoodi.
 *
 * The readings cannot show that a key controls an address at all. An address left by a contract creation that stored
 * no code has no code, a count of at least one and no key; an address nothing has been deployed to yet has no code
 * and a count of zero. A status that rests on an address without code therefore carries KEY_EXISTENCE_ASSUMED, and
 * every report lists N_SIGNER_KEY_EXISTS. Read as a key, the first case errs towards reporting exposure.
 */
export const KEY_RULE_CHAINS: readonly string[] = ["1", "11155111", "17000", "560048"];

export type Stage = "account" | "signers";

/** How one reading of a plan ended. NO_RESULT and ERROR carry no value and are never read as zero or as absence. */
export type ReadingState = "VALUE" | "NO_RESULT" | "ERROR";

export type Finality = "FINALIZED" | "UNFINALIZED" | "UNKNOWN_FINALITY";

/** NO_CODE and DELEGATED name what the address is, not who holds it: an address without code is read as one presumed signer. */
export type StructureKind = "NO_CODE" | "DELEGATED" | "THRESHOLD_SIGNERS" | "UNRECOGNIZED_CONTRACT" | "NOT_READ";

export type CodeKind = "NONE" | "DELEGATION" | "CONTRACT" | "NOT_READ";

/**
 * What the account state implies about one signer. Every value is a statement about state that was read, never about
 * a signature that was seen: EXPOSURE_INFERRED_FROM_STATE says that, if a key controls the address, a signature by it
 * is on chain; TRANSACTION_COUNT_ZERO says only that the count is zero.
 */
export type KeyStatus = "EXPOSURE_INFERRED_FROM_STATE" | "TRANSACTION_COUNT_ZERO" | "CONTRACT_SIGNER" | "NOT_INFERRED" | "NOT_READ";

/** The observation a status rests on, named as what was read and not as what is concluded from it. */
export type KeyBasis = "TRANSACTION_COUNT_ABOVE_ZERO" | "EIP7702_DELEGATION" | null;

export type PathKind = "MODULE" | "DELEGATE" | "GUARD" | "MODULE_GUARD" | "FALLBACK_HANDLER";

/** The classification has no favourable value: the readings can show exposure, never its absence. */
export type Exposure = "THRESHOLD_MET_BY_INFERRED_EXPOSURE" | "NOT_ESTABLISHED";

export type Limitation =
  | "TRANSPORT_FIDELITY_NOT_VERIFIED" | "STATE_READS_PINNED_BY_NUMBER" | "BLOCK_NOT_FINALIZED" | "FINALITY_NOT_READ" | "KEY_RULE_NOT_DEFINED_FOR_CHAIN"
  | "STRUCTURE_NOT_READ" | "CONTRACT_NOT_RECOGNIZED" | "IMPLEMENTATION_NOT_COMPARED" | "IMPLEMENTATION_DIFFERS_FROM_EXPECTED"
  | "SIGNER_NOT_READ" | "CONTRACT_SIGNER_NOT_READ" | "OTHER_CHAINS_NOT_EXAMINED" | "SIGNATURES_INSIDE_OTHER_TRANSACTIONS_NOT_EXAMINED"
  | "MODULES_PRESENT" | "MODULE_LIST_INCOMPLETE" | "MODULES_NOT_READ" | "GUARD_PRESENT" | "MODULE_GUARD_PRESENT" | "DELEGATE_PRESENT"
  | "FALLBACK_HANDLER_PRESENT" | "CONTROL_SLOT_NOT_READ" | "CONTROL_PATH_NOT_READ" | "KEY_EXISTENCE_ASSUMED";

/** Fixed statement identifiers of what no report establishes. Every report lists all of them. */
export const DOES_NOT_ESTABLISH = [
  "N_ABSENCE_OF_EXPOSURE", "N_ADVERSARY_CAPABILITY", "N_ASSET_OR_VALUE", "N_DIRECT_SIGNATURE_EVIDENCE", "N_GENUINE_IMPLEMENTATION", "N_OTHER_CONTROL_PATHS", "N_SIGNER_IDENTITY", "N_SIGNER_KEY_EXISTS", "N_TRANSPORT_FIDELITY",
] as const;

/** The one assumption under which an exposed key matters; the report names it and makes no claim about it. */
export const ASSUMPTION = "ADVERSARY_DERIVES_SECP256K1_PRIVATE_KEY_FROM_PUBLIC_KEY";

/**
 * The class of evidence every status of this reader rests on. The reader reads account state and no signature, so a
 * status is an inference from that state on the stated condition that a key controls the address. Evidence that a
 * signature was read is another class; this reader never reports it.
 */
export const EVIDENCE_CLASS = "ACCOUNT_STATE_INFERENCE";

/** How the state reads named their block: by its hash, so that every answer is about one block, or by its number. */
export type Pinning = "BLOCK_HASH" | "BLOCK_NUMBER";

/** Why a set of inputs was refused before any report was made. */
export type RefusalCode =
  | "RESPONSES_TOO_LARGE" | "RESPONSES_NOT_UTF8" | "RESPONSES_NOT_JSON" | "RESPONSES_NOT_A_BATCH" | "RESPONSE_MALFORMED"
  | "RESPONSE_ID_UNEXPECTED" | "RESPONSE_ID_DUPLICATE"
  | "CHAIN_NOT_READ" | "CHAIN_ID_MISMATCH" | "BLOCK_NOT_READ" | "BLOCK_NUMBER_MISMATCH" | "BLOCK_HASH_MISMATCH";

export const EXIT = { OK: 0, REFUSED: 2, USAGE: 64, NO_INPUT: 66, INTERNAL: 70, OUTPUT_FAILED: 73 } as const;
