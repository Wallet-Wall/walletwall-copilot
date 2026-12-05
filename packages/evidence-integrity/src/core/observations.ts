/**
 * The data the pure core exchanges with the layers that perform effects: the requests it yields (`Effect`) and the
 * observations it receives back. Every value is plain data; the core takes no function from its callers (DL-2).
 * File-system observations are made by the internal adapter (L4); identities and serialization by the identity binding
 * (L3). Pure type and helper module.
 */

import type { AccessReason, RegistryTag } from "./vocabulary.ts";

/** (device, file index) as exact unsigned 64-bit values (ID-1). Null means unavailable (ID-2). */
export interface Identity {
  readonly dev: bigint;
  readonly ino: bigint;
}

/** ID-2: a file index of 0, or none at all, is unavailable. */
export function identityAvailable(id: Identity | null | undefined): id is Identity {
  return id !== null && id !== undefined && id.ino !== 0n;
}

/** ID-1: two identities are equal only when both are available and their devices and indices are equal. */
export function identityEqual(a: Identity | null | undefined, b: Identity | null | undefined): boolean {
  return identityAvailable(a) && identityAvailable(b) && a.dev === b.dev && a.ino === b.ino;
}

export type EntryType = "DIRECTORY" | "REGULAR" | "LINK" | "OTHER";
export type Listing = "COMPLETE" | "INCOMPLETE" | "FAILED";

/** One enumeration record (FB-7). `listing` and `empty` describe directories on the root's device only. */
export interface EntryRecord {
  readonly rel: Uint8Array;
  readonly depth: number;
  readonly type: EntryType;
  readonly beyondDevice: boolean;
  readonly identity: Identity;
  readonly size: bigint;
  readonly listing: Listing | null;
  readonly listingReason: AccessReason | null;
  readonly empty: boolean;
}

/** The anchored scope root (FB-2): its canonical real path as bytes and its identity. Never emitted. */
export interface RootRef {
  readonly real: Uint8Array;
  readonly identity: Identity;
}

export type ScopeTooLargeReason = "ENTRIES" | "DEPTH" | "ENTRY_PATH_LENGTH" | "SCOPE_PATH_BYTES";

export type EnumerationResult =
  | { readonly kind: "COMPLETE"; readonly rootListing: "COMPLETE" | "INCOMPLETE"; readonly rootReason: AccessReason | null; readonly entries: readonly EntryRecord[] }
  | { readonly kind: "SCOPE_TOO_LARGE"; readonly reason: ScopeTooLargeReason }
  | { readonly kind: "IDENTITY_UNAVAILABLE"; readonly rel: Uint8Array }
  | { readonly kind: "ROOT_UNREADABLE"; readonly reason: AccessReason }
  | Interrupted;

export type InputFailureCode = "INPUT_NOT_FOUND" | "INPUT_UNREADABLE" | "INPUT_IS_LINK" | "INPUT_WRONG_TYPE" | "INPUT_IDENTITY_UNAVAILABLE" | "INPUT_CHANGED_DURING_READ" | "TOO_LARGE";

export type InputRead =
  | { readonly kind: "READ"; readonly bytes: Uint8Array; readonly sha512: string }
  | { readonly kind: "FAILED"; readonly code: InputFailureCode; readonly reason: AccessReason | "DIRECTORY" | "OTHER" | null }
  | Interrupted;

export type RootAcquisition =
  | { readonly kind: "ACQUIRED"; readonly root: RootRef }
  | { readonly kind: "FAILED"; readonly code: Exclude<InputFailureCode, "TOO_LARGE">; readonly reason: AccessReason | "NOT_A_DIRECTORY" | null }
  | Interrupted;

export type ReceiptPathInspection = { readonly kind: "INSPECTED"; readonly exists: boolean; readonly parentIsDirectory: boolean } | Interrupted;
export type OutsideScopeCheck = { readonly kind: "CHECKED"; readonly outside: boolean } | Interrupted;
export type RootStability = { readonly kind: "CHECKED"; readonly stable: boolean } | Interrupted;
export type SelfRead = { readonly kind: "READ"; readonly bytes: Uint8Array } | { readonly kind: "FAILED"; readonly reason: AccessReason | "CHANGED" } | Interrupted;

/** S4 to S8 of one declared file. `nlink` is the handle's link count once the handle check (S5) passed, else null. */
export type FileObservation =
  | { readonly kind: "UNREADABLE"; readonly reason: AccessReason; readonly nlink: bigint | null }
  | { readonly kind: "REPLACED"; readonly nlink: bigint | null }
  | { readonly kind: "SIZE_MISMATCH"; readonly nlink: bigint }
  | { readonly kind: "BYTES_READ"; readonly nlink: bigint }
  | { readonly kind: "MODIFIED"; readonly nlink: bigint }
  | { readonly kind: "READ"; readonly sha512: string; readonly sha256: string | null; readonly nlink: bigint }
  | Interrupted;

/** T1 to T8 of a FINGERPRINT target (FP-2). */
export type TargetObservation =
  | { readonly kind: "NOT_FOUND" }
  | { readonly kind: "UNREADABLE"; readonly reason: AccessReason; readonly nlink: bigint | null }
  | { readonly kind: "LINK" }
  | { readonly kind: "WRONG_TYPE"; readonly reason: "DIRECTORY" | "OTHER" }
  | { readonly kind: "IDENTITY_UNAVAILABLE" }
  | { readonly kind: "TOO_LARGE" }
  | { readonly kind: "REPLACED"; readonly nlink: bigint | null }
  | { readonly kind: "BYTES_READ"; readonly nlink: bigint }
  | { readonly kind: "MODIFIED"; readonly nlink: bigint }
  | { readonly kind: "READ"; readonly sha512: string; readonly nlink: bigint }
  | Interrupted;

/**
 * RE-4: what a failed receipt step left at the receipt path. NONE: nothing was created. INVALIDATED: the created file
 * was truncated to zero bytes through its creating descriptor. NOT_INVALIDATED: that truncation failed, so the file
 * may hold part of the receipt. UNCERTAIN: the receipt was written and synchronized but closing failed, so completion
 * is uncertain and the file was not truncated. No residual is ever a receipt (RE-8).
 */
export type ReceiptResidual = "NONE" | "INVALIDATED" | "NOT_INVALIDATED" | "UNCERTAIN";
export type ReceiptWrite = { readonly kind: "WRITTEN" } | { readonly kind: "FAILED"; readonly residual: ReceiptResidual };

export interface Interrupted {
  readonly kind: "INTERRUPTED";
}
export const INTERRUPTED: Interrupted = { kind: "INTERRUPTED" };

/** Identity-binding observations (L3). */
export type IdentityObservation = { readonly kind: "IDENTITY"; readonly canonical: string; readonly digest: string } | Interrupted;
export type SealObservation = { readonly kind: "SEALED"; readonly bytes: Uint8Array; readonly digest: string };
export type DigestObservation = { readonly kind: "DIGEST"; readonly digest: string } | Interrupted;
export type CanonicalObservation = { readonly kind: "CANONICAL"; readonly text: string } | { readonly kind: "NOT_JCS" } | Interrupted;

export type Observation =
  | EnumerationResult | InputRead | RootAcquisition | ReceiptPathInspection | OutsideScopeCheck | RootStability | SelfRead
  | FileObservation | TargetObservation | ReceiptWrite | IdentityObservation | SealObservation | DigestObservation | CanonicalObservation;

/**
 * A request yielded by a run procedure. `interruptible` is false for the effects after EVALUATION has completed: an
 * interrupt received then is deferred (LC-5 b). Effects with `layer` "fs" are performed by the file-system adapter (L4),
 * those with "identity" by the identity binding (L3).
 */
export type Effect = (
  | { readonly op: "INSPECT_RECEIPT_PATH"; readonly layer: "fs"; readonly path: string }
  | { readonly op: "ACQUIRE_ROOT"; readonly layer: "fs"; readonly path: string }
  | { readonly op: "RECEIPT_OUTSIDE_SCOPE"; readonly layer: "fs"; readonly path: string; readonly root: RootRef }
  | { readonly op: "READ_INPUT"; readonly layer: "fs"; readonly role: "MANIFEST" | "EXPECTATION_FILE" | "VECTOR_FILE"; readonly path: string; readonly limit: bigint }
  | { readonly op: "ENUMERATE"; readonly layer: "fs"; readonly root: RootRef }
  | { readonly op: "ROOT_STABLE"; readonly layer: "fs"; readonly path: string; readonly root: RootRef }
  | { readonly op: "READ_SELF"; readonly layer: "fs"; readonly root: RootRef; readonly entry: EntryRecord; readonly limit: bigint }
  | { readonly op: "OBSERVE_FILE"; readonly layer: "fs"; readonly root: RootRef; readonly entry: EntryRecord; readonly declaredBytes: bigint; readonly sha256: boolean }
  | { readonly op: "OBSERVE_TARGET"; readonly layer: "fs"; readonly path: string }
  | { readonly op: "WRITE_RECEIPT"; readonly layer: "fs"; readonly path: string; readonly bytes: Uint8Array }
  | { readonly op: "IDENTITY"; readonly layer: "identity"; readonly tag: RegistryTag; readonly value: unknown }
  | { readonly op: "SEAL_RECEIPT"; readonly layer: "identity"; readonly receipt: unknown }
  | { readonly op: "DIGEST"; readonly layer: "identity"; readonly bytes: Uint8Array; readonly repeat: bigint }
  | { readonly op: "CANONICAL"; readonly layer: "identity"; readonly value: unknown }
) & { readonly interruptible: boolean; readonly stage: Stage };

export type Stage = "OUTPUT_PREFLIGHT" | "ACQUISITION" | "ENUMERATION" | "EVALUATION" | "RECEIPT";
