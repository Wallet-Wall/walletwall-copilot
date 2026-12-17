/**
 * Per-file decisions (LC-4), exclusions (AX-11, AX-12) and CLASSIFICATION (section 12) as pure functions of the
 * enumeration records and of the observations the adapter made. Declared paths are matched by exact bytes against the
 * records (NP-4); the operating system never resolves a declared name here (I-13). Pure.
 */

import { toHex, utf8 } from "./bytes.ts";
import type { AdmittedManifest, FileEntry } from "./manifest.ts";
import { finding, type ExclusionTally, type FileRow, type Finding } from "./objects.ts";
import type { EntryRecord, EnumerationResult, FileObservation } from "./observations.ts";
import { PATHREF_PREFIX, pathRef } from "./pathref.ts";
import { LIMITS, type AccessReason, type PrimaryStatus, type Reason } from "./vocabulary.ts";

export type CompleteEnumeration = Extract<EnumerationResult, { kind: "COMPLETE" }>;

export interface ScopeIndex {
  readonly byRel: ReadonlyMap<string, EntryRecord>;
  readonly rootComplete: boolean;
  readonly enumeration: CompleteEnumeration;
}

export function indexScope(e: CompleteEnumeration): ScopeIndex {
  const byRel = new Map<string, EntryRecord>();
  for (const r of e.entries) byRel.set(toHex(r.rel), r);
  return { byRel, rootComplete: e.rootListing === "COMPLETE", enumeration: e };
}

export type Located =
  | { readonly kind: "FOUND"; readonly entry: EntryRecord }
  | { readonly kind: "MISSING" }
  | { readonly kind: "PATH_COMPONENT" }
  | { readonly kind: "DIRECTORY_UNREADABLE" };

/** S2 (and the exclusion location of AX-11, AX-12): walk the declared path through the records from the root. */
export function locate(index: ScopeIndex, path: string): Located {
  const segments = path.split("/");
  let listingComplete = index.rootComplete;
  for (let k = 0; k < segments.length; k++) {
    const rec = index.byRel.get(toHex(utf8(segments.slice(0, k + 1).join("/"))));
    if (rec === undefined) return listingComplete ? { kind: "MISSING" } : { kind: "DIRECTORY_UNREADABLE" };
    if (k === segments.length - 1) return { kind: "FOUND", entry: rec };
    if (rec.type !== "DIRECTORY" || rec.beyondDevice) return { kind: "PATH_COMPONENT" };
    listingComplete = rec.listing === "COMPLETE";
  }
  return { kind: "MISSING" };
}

/** S3: why a recorded entry is not a regular file on the root's device, or null when it is. */
export function notRegularReason(entry: EntryRecord): "DEVICE_BOUNDARY" | "DIRECTORY" | "LINK" | "OTHER" | null {
  if (entry.beyondDevice) return "DEVICE_BOUNDARY";
  if (entry.type === "REGULAR") return null;
  return entry.type;
}

/** One decided declared file: its row and the findings that belong to it. */
export interface Decision {
  readonly row: FileRow;
  readonly findings: readonly Finding[];
}

const dimensions = (entry: FileEntry, content: FileRow["content"], compatibility: "MATCHED" | "MISMATCHED" | "NOT_EVALUATED"): Pick<FileRow, "content" | "compatibility"> => ({
  content,
  compatibility: entry.sha256 === null ? "NOT_DECLARED" : compatibility,
});

export function decide(entry: FileEntry, status: PrimaryStatus, reason: Reason | null, extra: readonly Finding[] = []): Decision {
  const content = status === "MATCHED" || status === "COMPATIBILITY_DIGEST_MISMATCH" ? "MATCHED" : status === "CONTENT_MISMATCH" ? "MISMATCHED" : "NOT_EVALUATED";
  const compat = status === "MATCHED" ? "MATCHED" : status === "COMPATIBILITY_DIGEST_MISMATCH" ? "MISMATCHED" : "NOT_EVALUATED";
  const row: FileRow = { path: entry.path, status, reason, ...dimensions(entry, content, compat) };
  const own = status === "MATCHED" ? [] : [finding(status, entry.path, reason)];
  return { row, findings: [...own, ...extra] };
}

/** S1 (PRECHECK): the declared size above the file limit. */
export const refusedByLimit = (entry: FileEntry): boolean => entry.bytes > LIMITS.fileBytes;

/** S2 and S3 from the records; returns the entry to open, or the decision. */
export function preOpen(index: ScopeIndex, entry: FileEntry): { readonly open: EntryRecord } | { readonly decision: Decision } {
  const loc = locate(index, entry.path);
  if (loc.kind === "MISSING") return { decision: decide(entry, "MISSING", null) };
  if (loc.kind === "PATH_COMPONENT") return { decision: decide(entry, "NOT_REGULAR_FILE", "PATH_COMPONENT") };
  if (loc.kind === "DIRECTORY_UNREADABLE") return { decision: decide(entry, "UNREADABLE", "DIRECTORY_UNREADABLE") };
  const why = notRegularReason(loc.entry);
  if (why !== null) return { decision: decide(entry, "NOT_REGULAR_FILE", why) };
  return { open: loc.entry };
}

/** S4 to S9 from the adapter's observation (never INTERRUPTED here). */
export function afterObservation(entry: FileEntry, obs: Exclude<FileObservation, { kind: "INTERRUPTED" }>): Decision {
  const hard = obs.nlink !== null && obs.nlink > 1n ? [finding("HARD_LINK_PRESENT", entry.path)] : [];
  switch (obs.kind) {
    case "UNREADABLE":
      return decide(entry, "UNREADABLE", obs.reason, hard);
    case "REPLACED":
      return decide(entry, "CHANGED_DURING_VERIFICATION", "REPLACED", hard);
    case "SIZE_MISMATCH":
      return decide(entry, "SIZE_MISMATCH", null, hard);
    case "BYTES_READ":
      return decide(entry, "CHANGED_DURING_VERIFICATION", "BYTES_READ", hard);
    case "MODIFIED":
      return decide(entry, "CHANGED_DURING_VERIFICATION", "MODIFIED", hard);
    case "READ":
      if (obs.sha512 !== entry.sha512) return decide(entry, "CONTENT_MISMATCH", null, hard);
      if (entry.sha256 !== null && obs.sha256 !== entry.sha256) return decide(entry, "COMPATIBILITY_DIGEST_MISMATCH", null, hard);
      return decide(entry, "MATCHED", null, hard);
  }
}

export type SelfPlan =
  | { readonly kind: "DECIDED"; readonly finding: Finding; readonly tally: keyof ExclusionTally }
  | { readonly kind: "READ"; readonly entry: EntryRecord };

/** AX-11 up to the read: the self file, located through the records. */
export function planSelf(index: ScopeIndex, selfPath: string, manifestLength: number): SelfPlan {
  const loc = locate(index, selfPath);
  if (loc.kind === "MISSING") return { kind: "DECIDED", finding: finding("SELF_PATH_ABSENT", selfPath), tally: "absent" };
  if (loc.kind === "DIRECTORY_UNREADABLE") return { kind: "DECIDED", finding: finding("EXCLUDED_PATH_UNREADABLE", selfPath, "DIRECTORY_UNREADABLE"), tally: "unreadable" };
  if (loc.kind === "PATH_COMPONENT") return { kind: "DECIDED", finding: finding("EXCLUDED_PATH_NOT_REGULAR", selfPath, "PATH_COMPONENT"), tally: "notRegular" };
  const why = notRegularReason(loc.entry);
  if (why !== null) return { kind: "DECIDED", finding: finding("EXCLUDED_PATH_NOT_REGULAR", selfPath, why), tally: "notRegular" };
  if (loc.entry.size !== BigInt(manifestLength)) return { kind: "DECIDED", finding: finding("SELF_PATH_CONTENT_DIFFERS", selfPath), tally: "contentDiffers" };
  return { kind: "READ", entry: loc.entry };
}

/** AX-11 after the read. */
export function selfAfterRead(selfPath: string, read: { readonly kind: "READ"; readonly bytes: Uint8Array } | { readonly kind: "FAILED"; readonly reason: AccessReason | "CHANGED" }, manifestBytes: Uint8Array): { finding: Finding; tally: keyof ExclusionTally } {
  if (read.kind === "FAILED") return { finding: finding("EXCLUDED_PATH_UNREADABLE", selfPath, read.reason), tally: "unreadable" };
  const equal = read.bytes.length === manifestBytes.length && read.bytes.every((b, i) => b === manifestBytes[i]);
  return equal ? { finding: finding("EXCLUDED_SELF", selfPath), tally: "present" } : { finding: finding("SELF_PATH_CONTENT_DIFFERS", selfPath), tally: "contentDiffers" };
}

/** AX-12: a sidecar is located, never opened. */
export function decideSidecar(index: ScopeIndex, path: string): { finding: Finding; tally: keyof ExclusionTally } {
  const loc = locate(index, path);
  if (loc.kind === "MISSING") return { finding: finding("SIDECAR_ABSENT", path), tally: "absent" };
  if (loc.kind === "DIRECTORY_UNREADABLE") return { finding: finding("EXCLUDED_PATH_UNREADABLE", path, "DIRECTORY_UNREADABLE"), tally: "unreadable" };
  if (loc.kind === "PATH_COMPONENT") return { finding: finding("EXCLUDED_PATH_NOT_REGULAR", path, "PATH_COMPONENT"), tally: "notRegular" };
  const why = notRegularReason(loc.entry);
  if (why !== null) return { finding: finding("EXCLUDED_PATH_NOT_REGULAR", path, why), tally: "notRegular" };
  return { finding: finding("EXCLUDED_SIDECAR", path), tally: "present" };
}

/**
 * CLASSIFICATION (section 12): unreadable and empty directories, extra entries and aliasing, from the records alone.
 * Performed only when EVALUATION started (LC-3).
 */
export function classify(index: ScopeIndex, manifest: AdmittedManifest): Finding[] {
  const out: Finding[] = [];
  const e = index.enumeration;
  if (e.rootListing !== "COMPLETE") out.push(finding("SCOPE_DIRECTORY_UNREADABLE", PATHREF_PREFIX, e.rootReason ?? "IO"));
  const declared = new Set(manifest.files.map((f) => toHex(utf8(f.path))));
  const excluded = new Set([...(manifest.selfPath === null ? [] : [manifest.selfPath]), ...manifest.sidecarPaths].map((p) => toHex(utf8(p))));
  for (const r of e.entries) {
    const ref = pathRef(r.rel);
    if (r.type === "DIRECTORY" && !r.beyondDevice) {
      if (r.listing !== "COMPLETE") out.push(finding("SCOPE_DIRECTORY_UNREADABLE", ref, r.listingReason ?? "IO"));
      else if (r.empty) out.push(finding("EMPTY_DIRECTORY", ref));
      continue;
    }
    const key = toHex(r.rel);
    if (declared.has(key) || excluded.has(key)) continue;
    if (r.type === "REGULAR" && !r.beyondDevice) out.push(finding("EXTRA_FILE", ref));
    else out.push(finding("EXTRA_NON_REGULAR", ref, r.beyondDevice ? "DEVICE_BOUNDARY" : r.type === "LINK" ? "LINK" : "OTHER"));
  }
  // ID-3 and ID-4: aliasing by enumeration identity.
  const idKey = (r: EntryRecord): string => `${r.identity.dev.toString()}:${r.identity.ino.toString()}`;
  const exclusionIds = new Set<string>();
  for (const p of [...(manifest.selfPath === null ? [] : [manifest.selfPath]), ...manifest.sidecarPaths]) {
    const loc = locate(index, p);
    if (loc.kind === "FOUND") exclusionIds.add(idKey(loc.entry));
  }
  const seen = new Set<string>();
  for (const f of manifest.files) {
    const loc = locate(index, f.path);
    if (loc.kind !== "FOUND") continue;
    const key = idKey(loc.entry);
    if (seen.has(key)) out.push(finding("ALIASED_PHYSICAL_FILE", f.path, "DECLARED_PATH"));
    seen.add(key);
    if (exclusionIds.has(key)) out.push(finding("ALIASED_PHYSICAL_FILE", f.path, "EXCLUDED_PATH"));
  }
  return out;
}

export function emptyTally(manifest: AdmittedManifest): ExclusionTally {
  const declared = (manifest.selfPath === null ? 0 : 1) + manifest.sidecarPaths.length;
  return { declared, present: 0, absent: 0, notRegular: 0, contentDiffers: 0, unreadable: 0, notChecked: declared };
}

/** Move one exclusion from notChecked to its decided count. */
export function tallyDecided(t: ExclusionTally, member: keyof ExclusionTally): void {
  t[member]++;
  t.notChecked--;
}
