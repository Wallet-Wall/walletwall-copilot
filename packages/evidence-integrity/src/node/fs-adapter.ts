/**
 * L4, the internal file-system adapter (DL-4): every file-system operation of the offline verifier. It performs the
 * auxiliary-read procedure (AX-2 to AX-7), root acquisition and stability (FB-1 to FB-3), the canonical traversal with
 * its limits (FB-4 to FB-7), the per-file steps S4 to S8, the target steps T1 to T8, the receipt-path checks (AX-13) and
 * the receipt step (RE-4: exclusive creation, write, synchronization and close on one descriptor; after a failure,
 * invalidation through that same descriptor; no path is ever reopened, renamed or deleted). It observes and reports;
 * the pure core decides.
 *
 * Names are handled as bytes (NP-1): directory listings use buffer encoding and every entry is addressed by the root's
 * real path joined with its name bytes; on Windows such paths are namespaced (\\?\) so no Win32 normalization applies.
 * Identities are exact 64-bit values (bigint stats) compared by ID-1. Nothing here is exported from a package entry
 * point. The command line imports only `createProductionAdapter`; tests reach `createAdapterForTests`, the
 * fault-injecting construction over substituted primitive operations, which the command line never imports.
 */

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { identityAvailable, identityEqual, type Effect, type EntryRecord, type EnumerationResult, type FileObservation, type Identity, type InputRead, type Observation, type OutsideScopeCheck, type ReceiptPathInspection, type ReceiptResidual, type ReceiptWrite, type RootAcquisition, type RootRef, type RootStability, type SelfRead, type TargetObservation } from "../core/observations.ts";
import { LIMITS, type AccessReason } from "../core/vocabulary.ts";

/** The stat fields the adapter uses, as exact integers. */
export interface Stats {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly nlink: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

export type PathArg = string | Uint8Array;

/** A read-only handle (auxiliary reads, scope files, fingerprint targets). */
export interface Handle {
  stat(): Promise<Stats>;
  read(buffer: Uint8Array, length: number, position: number): Promise<number>;
  close(): Promise<void>;
}

/**
 * The receipt file this invocation created exclusively (RE-4). Every operation acts on the descriptor the exclusive
 * creation returned; nothing here reopens, renames or deletes a path. The operations are synchronous, so the receipt
 * step runs as one task that no handled interrupt request can divide (LC-5 c).
 */
export interface ReceiptFile {
  writeAll(bytes: Uint8Array): void;
  sync(): void;
  /** Invalidation (RE-4): truncate the created file to zero bytes. */
  truncate(): void;
  close(): void;
}

/** The primitive operations every adapter method is built on. Tests substitute them to inject faults. */
export interface FsOps {
  readonly windows: boolean;
  lstat(p: PathArg): Promise<Stats>;
  stat(p: PathArg): Promise<Stats>;
  realpath(p: PathArg): Promise<Uint8Array>;
  openRead(p: PathArg): Promise<Handle>;
  /** Exclusive creation (never following or replacing an existing entry; POSIX mode 0600). */
  createExclusiveSync(p: PathArg): ReceiptFile;
  /** At most `max` + 1 names of a directory, as bytes, in the order the system lists them. */
  readNames(p: PathArg, max: number): Promise<Uint8Array[]>;
}

export interface SignalLike {
  readonly aborted: boolean;
}

export interface Adapter {
  perform(effect: Extract<Effect, { layer: "fs" }>, signal: SignalLike): Promise<Observation>;
}

const errnoCode = (e: unknown): string | undefined => (e !== null && typeof e === "object" && "code" in e && typeof e.code === "string" ? e.code : undefined);

function accessReason(e: unknown): AccessReason {
  switch (errnoCode(e)) {
    case "EACCES":
    case "EPERM":
      return "PERMISSION";
    case "EBUSY":
    case "ETXTBSY":
      return "BUSY";
    case "ENOENT":
    case "ENOTDIR":
      return "VANISHED";
    case "ENAMETOOLONG":
      return "PLATFORM_PATH_LIMIT";
    default:
      return "IO";
  }
}
const notFound = (e: unknown): boolean => errnoCode(e) === "ENOENT" || errnoCode(e) === "ENOTDIR";
const isLoop = (e: unknown): boolean => errnoCode(e) === "ELOOP" || errnoCode(e) === "EMLINK";
const idOf = (s: Stats): Identity | null => (s.ino === 0n ? null : { dev: s.dev, ino: s.ino });
const sameAttributes = (a: Stats, b: Stats): boolean => identityEqual(idOf(a), idOf(b)) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const CHUNK = Number(LIMITS.hashChunkBytes);

/** The OS path of a scope entry: the root's real path joined with the relative name bytes (namespaced on Windows). */
export function entryPath(ops: Pick<FsOps, "windows">, root: RootRef, rel: Uint8Array): Uint8Array {
  if (!ops.windows) return rel.length === 0 ? root.real : Buffer.concat([root.real, Buffer.from("/"), rel]);
  const real = Buffer.from(root.real);
  const text = real.toString("latin1");
  const BS = String.fromCharCode(92);
  let prefix: Buffer;
  if (text.startsWith(`${BS}${BS}?${BS}`)) prefix = real;
  else if (text.startsWith(`${BS}${BS}`)) prefix = Buffer.concat([Buffer.from(`${BS}${BS}?${BS}UNC${BS}`), real.subarray(2)]);
  else prefix = Buffer.concat([Buffer.from(`${BS}${BS}?${BS}`), real]);
  if (rel.length === 0) return prefix;
  const relBs = Buffer.from(rel).map((b) => (b === 0x2f ? 0x5c : b));
  const sep = prefix[prefix.length - 1] === 0x5c ? Buffer.alloc(0) : Buffer.from(BS);
  return Buffer.concat([prefix, sep, relBs]);
}

/** Read through an open handle in bounded chunks (AX-6, S7, T7). */
async function boundedRead(handle: Handle, max: bigint, signal: SignalLike, onChunk: (chunk: Uint8Array) => void): Promise<{ kind: "OK"; total: bigint } | { kind: "ERROR" } | { kind: "INTERRUPTED" }> {
  const buffer = new Uint8Array(CHUNK);
  let total = 0n;
  for (;;) {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    const room = max - total;
    if (room <= 0n) return { kind: "OK", total };
    const want = room < BigInt(CHUNK) ? Number(room) : CHUNK;
    let n: number;
    try {
      n = await handle.read(buffer, want, Number(total));
    } catch {
      return { kind: "ERROR" };
    }
    if (n === 0) return { kind: "OK", total };
    onChunk(buffer.subarray(0, n));
    total += BigInt(n);
  }
}

async function closeQuietly(h: Handle): Promise<void> {
  try {
    await h.close();
  } catch {
    // A failed close after reading changes no observation made before it.
  }
}

function adapterOver(ops: FsOps): Adapter {
  /** AX-4 to AX-7 on an entry whose identity and size are known (`expected`). */
  async function readKnown(p: PathArg, expected: { identity: Identity; size: bigint } | null, limit: bigint, signal: SignalLike):
    Promise<{ kind: "READ"; bytes: Uint8Array; sha512: string } | { kind: "OPEN_FAILED"; reason: AccessReason } | { kind: "CHANGED" } | { kind: "IO" } | { kind: "INTERRUPTED" }> {
    let handle: Handle;
    try {
      handle = await ops.openRead(p);
    } catch (e) {
      return isLoop(e) ? { kind: "CHANGED" } : { kind: "OPEN_FAILED", reason: accessReason(e) };
    }
    try {
      const before = await handle.stat();
      if (!before.isFile() || (expected !== null && (!identityEqual(idOf(before), expected.identity) || before.size !== expected.size))) return { kind: "CHANGED" };
      const parts: Uint8Array[] = [];
      const hash = createHash("sha512");
      const r = await boundedRead(handle, limit + 1n, signal, (c) => {
        parts.push(Uint8Array.from(c));
        hash.update(c);
      });
      if (r.kind === "INTERRUPTED") return r;
      if (r.kind === "ERROR") return { kind: "IO" };
      if (r.total !== before.size) return { kind: "CHANGED" };
      const after = await handle.stat();
      if (!sameAttributes(before, after)) return { kind: "CHANGED" };
      return { kind: "READ", bytes: Buffer.concat(parts), sha512: hash.digest("hex") };
    } catch {
      return { kind: "IO" };
    } finally {
      await closeQuietly(handle);
    }
  }

  async function readInput(p: string, limit: bigint, signal: SignalLike): Promise<InputRead> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    let st: Stats;
    try {
      st = await ops.lstat(p);
    } catch (e) {
      return notFound(e) ? { kind: "FAILED", code: "INPUT_NOT_FOUND", reason: null } : { kind: "FAILED", code: "INPUT_UNREADABLE", reason: accessReason(e) };
    }
    if (st.isSymbolicLink()) return { kind: "FAILED", code: "INPUT_IS_LINK", reason: null };
    if (!st.isFile()) return { kind: "FAILED", code: "INPUT_WRONG_TYPE", reason: st.isDirectory() ? "DIRECTORY" : "OTHER" };
    const id = idOf(st);
    if (!identityAvailable(id)) return { kind: "FAILED", code: "INPUT_IDENTITY_UNAVAILABLE", reason: null };
    if (st.size > limit) return { kind: "FAILED", code: "TOO_LARGE", reason: null };
    const r = await readKnown(p, { identity: id, size: st.size }, limit, signal);
    switch (r.kind) {
      case "READ":
        return { kind: "READ", bytes: r.bytes, sha512: r.sha512 };
      case "INTERRUPTED":
        return r;
      case "OPEN_FAILED":
        return { kind: "FAILED", code: "INPUT_UNREADABLE", reason: r.reason };
      case "IO":
        return { kind: "FAILED", code: "INPUT_UNREADABLE", reason: "IO" };
      case "CHANGED":
        return { kind: "FAILED", code: "INPUT_CHANGED_DURING_READ", reason: null };
    }
  }

  async function acquireRoot(p: string, signal: SignalLike): Promise<RootAcquisition> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    let st: Stats;
    try {
      st = await ops.lstat(p);
    } catch (e) {
      return notFound(e) ? { kind: "FAILED", code: "INPUT_NOT_FOUND", reason: null } : { kind: "FAILED", code: "INPUT_UNREADABLE", reason: accessReason(e) };
    }
    if (st.isSymbolicLink()) return { kind: "FAILED", code: "INPUT_IS_LINK", reason: null };
    if (!st.isDirectory()) return { kind: "FAILED", code: "INPUT_WRONG_TYPE", reason: "NOT_A_DIRECTORY" };
    const id = idOf(st);
    if (!identityAvailable(id)) return { kind: "FAILED", code: "INPUT_IDENTITY_UNAVAILABLE", reason: null };
    try {
      const real = await ops.realpath(p);
      const root: RootRef = { real, identity: id };
      const again = await ops.stat(entryPath(ops, root, new Uint8Array(0)));
      if (!identityEqual(idOf(again), id)) return { kind: "FAILED", code: "INPUT_CHANGED_DURING_READ", reason: null };
      return { kind: "ACQUIRED", root };
    } catch {
      return { kind: "FAILED", code: "INPUT_CHANGED_DURING_READ", reason: null };
    }
  }

  async function rootStable(p: string, root: RootRef, signal: SignalLike): Promise<RootStability> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    try {
      const real = await ops.realpath(p);
      if (Buffer.compare(Buffer.from(real), Buffer.from(root.real)) !== 0) return { kind: "CHECKED", stable: false };
      const st = await ops.stat(entryPath(ops, root, new Uint8Array(0)));
      return { kind: "CHECKED", stable: identityEqual(idOf(st), root.identity) };
    } catch {
      return { kind: "CHECKED", stable: false };
    }
  }

  async function enumerate(root: RootRef, signal: SignalLike): Promise<EnumerationResult> {
    type Mutable = { -readonly [K in keyof EntryRecord]: EntryRecord[K] };
    const entries: Mutable[] = [];
    let count = 0n;
    let pathBytes = 0n;
    type Refusal = Exclude<EnumerationResult, { kind: "COMPLETE" }>;
    const list = async (dirRel: Uint8Array): Promise<{ names: Uint8Array[] } | { error: AccessReason } | Refusal> => {
      if (signal.aborted) return { kind: "INTERRUPTED" };
      let names: Uint8Array[];
      try {
        names = await ops.readNames(entryPath(ops, root, dirRel), Number(LIMITS.scopeEntries - count));
      } catch (e) {
        return { error: accessReason(e) };
      }
      count += BigInt(names.length);
      if (count > LIMITS.scopeEntries) return { kind: "SCOPE_TOO_LARGE", reason: "ENTRIES" };
      return { names: [...names].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))) };
    };
    /** Process one directory's names, depth-first in pre-order; returns a refusal, or the directory's listing state. */
    const walk = async (dirRel: Uint8Array, depth: number, names: Uint8Array[]): Promise<Refusal | { incomplete: AccessReason | null }> => {
      let incomplete: AccessReason | null = null;
      for (const name of names) {
        const rel = dirRel.length === 0 ? Uint8Array.from(name) : Buffer.concat([dirRel, Buffer.from("/"), name]);
        const d = depth + 1;
        if (BigInt(d) > LIMITS.scopeDepth) return { kind: "SCOPE_TOO_LARGE", reason: "DEPTH" };
        if (BigInt(rel.length) > LIMITS.entryPathBytes) return { kind: "SCOPE_TOO_LARGE", reason: "ENTRY_PATH_LENGTH" };
        pathBytes += BigInt(rel.length);
        if (pathBytes > LIMITS.scopePathBytes) return { kind: "SCOPE_TOO_LARGE", reason: "SCOPE_PATH_BYTES" };
        if (signal.aborted) return { kind: "INTERRUPTED" };
        let st: Stats;
        try {
          st = await ops.lstat(entryPath(ops, root, rel));
        } catch (e) {
          incomplete ??= accessReason(e);
          continue;
        }
        const id = idOf(st);
        if (!identityAvailable(id)) return { kind: "IDENTITY_UNAVAILABLE", rel };
        const type = st.isSymbolicLink() ? "LINK" : st.isDirectory() ? "DIRECTORY" : st.isFile() ? "REGULAR" : "OTHER";
        const beyondDevice = st.dev !== root.identity.dev;
        const record: Mutable = { rel, depth: d, type, beyondDevice, identity: id, size: st.size, listing: null, listingReason: null, empty: false };
        entries.push(record);
        if (type === "DIRECTORY" && !beyondDevice) {
          const sub = await list(rel);
          if ("kind" in sub) return sub;
          if ("error" in sub) {
            record.listing = "FAILED";
            record.listingReason = sub.error;
            continue;
          }
          const inner = await walk(rel, d, sub.names);
          if ("kind" in inner) return inner;
          record.listing = inner.incomplete === null ? "COMPLETE" : "INCOMPLETE";
          record.listingReason = inner.incomplete;
          record.empty = sub.names.length === 0;
        }
      }
      return { incomplete };
    };
    const top = await list(new Uint8Array(0));
    if ("kind" in top) return top;
    if ("error" in top) return { kind: "ROOT_UNREADABLE", reason: top.error };
    const done = await walk(new Uint8Array(0), 0, top.names);
    if ("kind" in done) return done;
    return { kind: "COMPLETE", rootListing: done.incomplete === null ? "COMPLETE" : "INCOMPLETE", rootReason: done.incomplete, entries };
  }

  async function readSelf(root: RootRef, entry: EntryRecord, limit: bigint, signal: SignalLike): Promise<SelfRead> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    const r = await readKnown(entryPath(ops, root, entry.rel), { identity: entry.identity, size: entry.size }, limit, signal);
    switch (r.kind) {
      case "READ":
        return { kind: "READ", bytes: r.bytes };
      case "INTERRUPTED":
        return r;
      case "OPEN_FAILED":
        return { kind: "FAILED", reason: r.reason };
      case "IO":
        return { kind: "FAILED", reason: "IO" };
      case "CHANGED":
        return { kind: "FAILED", reason: "CHANGED" };
    }
  }

  /** S4 to S8 for a declared file, or T6 to T8 for a target (`declared` null: the handle's size is used). */
  async function observe(p: PathArg, identity: Identity, declared: bigint | null, sha256: boolean, signal: SignalLike):
    Promise<Exclude<FileObservation, { kind: "INTERRUPTED" }> | { kind: "INTERRUPTED" }> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    let handle: Handle;
    try {
      handle = await ops.openRead(p);
    } catch (e) {
      return isLoop(e) ? { kind: "REPLACED", nlink: null } : { kind: "UNREADABLE", reason: accessReason(e), nlink: null };
    }
    try {
      const before = await handle.stat();
      if (!before.isFile() || !identityEqual(idOf(before), identity)) return { kind: "REPLACED", nlink: null };
      const nlink = before.nlink;
      const size = declared ?? before.size;
      if (declared !== null && before.size !== declared) return { kind: "SIZE_MISMATCH", nlink };
      // T6 (FP-2): a target is read only while its open handle reports at most the file limit. T5 checked the lstat
      // size; a handle reporting more means the target grew after T5, so it changed during verification and no byte
      // is read. The read budget below therefore never exceeds the limit plus the one sentinel byte (S7, T7).
      if (declared === null && before.size > LIMITS.fileBytes) return { kind: "MODIFIED", nlink };
      const h512 = createHash("sha512");
      const h256 = sha256 ? createHash("sha256") : null;
      const r = await boundedRead(handle, size + 1n, signal, (c) => {
        h512.update(c);
        h256?.update(c);
      });
      if (r.kind === "INTERRUPTED") return r;
      if (r.kind === "ERROR") return { kind: "UNREADABLE", reason: "IO", nlink };
      if (r.total !== size) return { kind: "BYTES_READ", nlink };
      const after = await handle.stat();
      if (!sameAttributes(before, after)) return { kind: "MODIFIED", nlink };
      let again: Stats;
      try {
        again = await ops.lstat(p);
      } catch {
        return { kind: "REPLACED", nlink };
      }
      if (!identityEqual(idOf(again), identity)) return { kind: "REPLACED", nlink };
      return { kind: "READ", sha512: h512.digest("hex"), sha256: h256 === null ? null : h256.digest("hex"), nlink };
    } catch {
      return { kind: "UNREADABLE", reason: "IO", nlink: null };
    } finally {
      await closeQuietly(handle);
    }
  }

  async function observeTarget(p: string, signal: SignalLike): Promise<TargetObservation> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    let st: Stats;
    try {
      st = await ops.lstat(p);
    } catch (e) {
      return notFound(e) ? { kind: "NOT_FOUND" } : { kind: "UNREADABLE", reason: accessReason(e), nlink: null };
    }
    if (st.isSymbolicLink()) return { kind: "LINK" };
    if (!st.isFile()) return { kind: "WRONG_TYPE", reason: st.isDirectory() ? "DIRECTORY" : "OTHER" };
    const id = idOf(st);
    if (!identityAvailable(id)) return { kind: "IDENTITY_UNAVAILABLE" };
    if (st.size > LIMITS.fileBytes) return { kind: "TOO_LARGE" };
    const o = await observe(p, id, null, false, signal);
    if (o.kind === "SIZE_MISMATCH") return { kind: "MODIFIED", nlink: o.nlink };
    if (o.kind === "READ") return { kind: "READ", sha512: o.sha512, nlink: o.nlink };
    return o;
  }

  async function inspectReceiptPath(p: string, signal: SignalLike): Promise<ReceiptPathInspection> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    let exists = true;
    try {
      await ops.lstat(p);
    } catch (e) {
      exists = !notFound(e);
    }
    let parentIsDirectory: boolean;
    try {
      parentIsDirectory = (await ops.stat(path.dirname(path.resolve(p)))).isDirectory();
    } catch {
      parentIsDirectory = false;
    }
    return { kind: "INSPECTED", exists, parentIsDirectory };
  }

  async function receiptOutsideScope(p: string, root: RootRef, signal: SignalLike): Promise<OutsideScopeCheck> {
    if (signal.aborted) return { kind: "INTERRUPTED" };
    try {
      const parentReal = Buffer.from(await ops.realpath(path.dirname(path.resolve(p))));
      const rootReal = Buffer.from(root.real);
      const sep = Buffer.from(ops.windows ? String.fromCharCode(92) : "/");
      const rootWithSep = rootReal[rootReal.length - 1] === sep[0] ? rootReal : Buffer.concat([rootReal, sep]);
      const fold = (b: Buffer): Buffer => (ops.windows ? Buffer.from(b.toString("utf8").toLowerCase()) : b);
      if (fold(parentReal).equals(fold(rootReal)) || fold(parentReal).subarray(0, rootWithSep.length).equals(fold(rootWithSep))) return { kind: "CHECKED", outside: false };
      // The identity chain from the parent up to the file-system root (fails closed on an unavailable identity).
      let dir = parentReal.toString("utf8");
      if (dir.includes(String.fromCharCode(0xfffd))) return { kind: "CHECKED", outside: false };
      for (;;) {
        const st = await ops.stat(dir);
        const id = idOf(st);
        if (!identityAvailable(id) || identityEqual(id, root.identity)) return { kind: "CHECKED", outside: false };
        const up = path.dirname(dir);
        if (up === dir) break;
        dir = up;
      }
      return { kind: "CHECKED", outside: true };
    } catch {
      return { kind: "CHECKED", outside: false };
    }
  }

  /**
   * RE-4, one synchronous step on one descriptor: no handled interrupt request can divide it (LC-5 c). WRITTEN only when
   * the write, the synchronization and the close all succeeded. After a failed write or synchronization the created
   * file is invalidated, truncated to zero bytes through the same descriptor while it is still open, then closed. After
   * a failed close the descriptor is no longer trusted: nothing more is done and completion is reported as uncertain.
   * No path is ever reopened, renamed or deleted, and a completed receipt is never truncated.
   */
  function writeReceipt(p: string, bytes: Uint8Array): ReceiptWrite {
    let file: ReceiptFile;
    try {
      file = ops.createExclusiveSync(p);
    } catch {
      return { kind: "FAILED", residual: "NONE" };
    }
    try {
      file.writeAll(bytes);
      file.sync();
    } catch {
      let residual: ReceiptResidual = "INVALIDATED";
      try {
        file.truncate();
      } catch {
        residual = "NOT_INVALIDATED";
      }
      if (residual === "INVALIDATED") {
        try {
          file.sync();
        } catch {
          // Best effort: no durability is claimed beyond the platform's operations (RE-8).
        }
      }
      try {
        file.close();
      } catch {
        // The residual was decided above; a failed close changes nothing that can still be done safely.
      }
      return { kind: "FAILED", residual };
    }
    try {
      file.close();
    } catch {
      return { kind: "FAILED", residual: "UNCERTAIN" };
    }
    return { kind: "WRITTEN" };
  }

  return {
    async perform(effect, signal) {
      switch (effect.op) {
        case "INSPECT_RECEIPT_PATH":
          return inspectReceiptPath(effect.path, signal);
        case "ACQUIRE_ROOT":
          return acquireRoot(effect.path, signal);
        case "RECEIPT_OUTSIDE_SCOPE":
          return receiptOutsideScope(effect.path, effect.root, signal);
        case "READ_INPUT":
          return readInput(effect.path, effect.limit, signal);
        case "ENUMERATE":
          return enumerate(effect.root, signal);
        case "ROOT_STABLE":
          return rootStable(effect.path, effect.root, signal);
        case "READ_SELF":
          return readSelf(effect.root, effect.entry, effect.limit, signal);
        case "OBSERVE_FILE":
          return observe(entryPath(ops, effect.root, effect.entry.rel), effect.entry.identity, effect.declaredBytes, effect.sha256, signal);
        case "OBSERVE_TARGET":
          return observeTarget(effect.path, signal);
        case "WRITE_RECEIPT":
          return writeReceipt(effect.path, effect.bytes);
      }
    },
  };
}

function toStats(s: fs.BigIntStats): Stats {
  return s;
}

function nodeHandle(h: fs.promises.FileHandle): Handle {
  return {
    stat: async () => toStats(await h.stat({ bigint: true })),
    read: async (buffer, length, position) => (await h.read(buffer, 0, length, position)).bytesRead,
    close: () => h.close(),
  };
}

/** The receipt file over the descriptor its exclusive creation returned (RE-4); no operation takes a path. */
function receiptFile(fd: number): ReceiptFile {
  return {
    writeAll: (bytes) => {
      let at = 0;
      while (at < bytes.length) at += fs.writeSync(fd, bytes, at, bytes.length - at);
    },
    sync: () => fs.fsyncSync(fd),
    truncate: () => fs.ftruncateSync(fd, 0),
    close: () => fs.closeSync(fd),
  };
}

const fsp = fs.promises;
const C = fs.constants;
const READ_FLAGS = C.O_RDONLY | (C.O_NOFOLLOW ?? 0) | (C.O_NONBLOCK ?? 0);
const CREATE_FLAGS = C.O_WRONLY | C.O_CREAT | C.O_EXCL | (C.O_NOFOLLOW ?? 0);
const asPath = (p: PathArg): string | Buffer => (typeof p === "string" ? p : Buffer.from(p));

/** The real primitive operations of this platform. */
function nodeOps(): FsOps {
  return {
    windows: path.sep === String.fromCharCode(92),
    lstat: async (p) => toStats(await fsp.lstat(asPath(p), { bigint: true })),
    stat: async (p) => toStats(await fsp.stat(asPath(p), { bigint: true })),
    realpath: async (p) => fsp.realpath(asPath(p), { encoding: "buffer" }),
    openRead: async (p) => nodeHandle(await fsp.open(asPath(p), READ_FLAGS)),
    createExclusiveSync: (p) => receiptFile(fs.openSync(asPath(p), CREATE_FLAGS, 0o600)),
    readNames: async (p, max) => {
      // Buffer-encoded names (NP-1); the runtime supports it, the type declarations list text encodings only.
      const dir = await fsp.opendir(asPath(p), { encoding: "buffer" as BufferEncoding });
      const names: Uint8Array[] = [];
      try {
        for (;;) {
          const e = await dir.read();
          if (e === null) break;
          names.push(Buffer.from(e.name as unknown as Uint8Array));
          if (names.length > max) break;
        }
      } finally {
        await dir.close().catch(() => undefined);
      }
      return names;
    },
  };
}

/** The production adapter: the only construction the command line imports. */
export function createProductionAdapter(): Adapter {
  return adapterOver(nodeOps());
}

/** Tests only: an adapter over substituted primitive operations (fault injection). Never imported by the command line. */
export function createAdapterForTests(wrap: (real: FsOps) => FsOps): Adapter {
  return adapterOver(wrap(nodeOps()));
}
