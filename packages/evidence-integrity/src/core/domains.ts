/**
 * Commitment-domain registry 0.2, draft 1 (spec/COMMITMENT_DOMAINS.md): admission of the machine-readable registry
 * (section 7.2), the relation of a byte string to a reserved prefix family (section 5.1), and the check of a tag
 * against the registry (section 7.3).
 *
 * DRAFT, and not part of WWIP 0.1. No module of the WWIP 0.1 verifier imports this file, so the verifier's behaviour
 * cannot depend on it; a test holds that line. Nothing here restricts what an L0 fingerprint is computed over (CD-12).
 *
 * Admission reports exactly one refusal: the first failing check, in the order of section 7.2. No refusal repeats an
 * input value: it carries a code from the closed list and a pointer built from member names and indices only. Pure:
 * no I/O, no clock, no randomness.
 */

import { compareAscii, utf8 } from "./bytes.ts";
import { isId, isVersionText } from "./grammar.ts";
import { decodeText, parseJsonText } from "./text.ts";

export const REGISTRY_TYPE = "walletwall.integrity.commitment-domain-registry";
export const REGISTRY_VERSION = "0.2-draft.1";
export const NAMESPACE_ROOT = "walletwall.";

/**
 * Pins of the two shipped draft files (conformance/wwip-domains/). The conformance harness holds each file to its pin
 * (T-DOM-01, T-DOM-04) and admits the registry file only after comparing it; changing a file changes its pin in the
 * same commit, in review.
 */
export const DRAFT_REGISTRY_FILE_SHA512 = "f789f2d65815a2b2205734f5f31e3c4f163bf9140a5b7d11df79ee3bf427c524bed47d8fd4b59c336237d8aaafd532b3df01c5a8b4909a95ab9d80c186578c82";
export const DRAFT_VECTOR_FILE_SHA512 = "a4c5675eb6179a14474ef76cc6c520cf948268b75fe4e93c178ea2914c2cb3bb2909b61aa993453ae1b35523709b0d536387b1d01d3186a5199b10e4db7f9260";

export const REGISTRY_LIMITS = {
  registryTextBytes: 262144,
  nestingDepth: 5,
  namespacesMax: 64,
  tagsMax: 256,
  familiesMax: 16,
  assignedMax: 64,
  numberDigits: 20,
} as const;

/** Refusal codes of registry admission, in check order (section 7.2). Closed. */
export const REGISTRY_CODES = [
  "REGISTRY_TOO_LARGE", "BOM_NOT_ALLOWED", "INVALID_UTF8", "JSON_SYNTAX", "DUPLICATE_MEMBER", "NESTING_TOO_DEEP", "LONE_SURROGATE",
  "NOT_AN_OBJECT", "WRONG_TYPE", "UNSUPPORTED_VERSION", "MALFORMED",
  "NOT_SORTED", "NAMESPACE_ROOT", "NAMESPACE_OVERLAP", "TAG_OUTSIDE_NAMESPACE", "TAG_IN_DELEGATED_NAMESPACE", "TAG_PREFIX_CONFLICT",
  "FAMILY_OVERLAP", "ASSIGNMENT_MISMATCH", "RESERVED_FAMILY_CONFLICT",
] as const;
export type RegistryCode = (typeof REGISTRY_CODES)[number];

export interface Namespace {
  readonly prefix: string;
  readonly owner: string;
  readonly governance: "CLOSED" | "DELEGATED";
  readonly definedBy: string;
}
export interface RegisteredTag {
  readonly tag: string;
  readonly status: "ACTIVE" | "RESERVED";
  readonly since: string;
}
export interface FamilyMember {
  readonly number: string;
  readonly prefix: string;
}
export interface PrefixFamily {
  readonly id: string;
  readonly owner: string;
  readonly head: string;
  readonly variable: "DECIMAL_DIGITS";
  readonly tail: string;
  readonly assigned: readonly FamilyMember[];
}
export interface DomainRegistry {
  readonly namespaces: readonly Namespace[];
  readonly tags: readonly RegisteredTag[];
  readonly families: readonly PrefixFamily[];
}
export type RegistryAdmission = { ok: true; registry: DomainRegistry } | { ok: false; code: RegistryCode; pointer: string | null };

export type FamilyRelation = { readonly relation: "MEMBER"; readonly number: string } | { readonly relation: "PARTIAL" } | { readonly relation: "NONE" };
export type Assignment = "ASSIGNED" | "UNASSIGNED" | "NEVER_ASSIGNABLE";
export type LeadingClassification =
  | { readonly relation: "MEMBER"; readonly family: string; readonly number: string; readonly assignment: Assignment }
  | { readonly relation: "PARTIAL" }
  | { readonly relation: "NONE" };
export type TagStatus = "MALFORMED_TAG" | "REGISTERED_ACTIVE" | "REGISTERED_RESERVED" | "DELEGATED" | "UNREGISTERED";
export interface TagCheck {
  readonly status: TagStatus;
  readonly owner: string | null;
}

const TAG_TEXT = /^[\x21-\x7e]{1,128}$/;
const REF = /^[\x20-\x7e]{1,128}$/;
const OWNER_ID = /^[A-Z][A-Z0-9_]{1,39}$/;
const LITERAL = /^[\x21-\x7e]{1,32}$/;
const MEMBER_NUMBER = /^[1-9][0-9]{0,19}$/;
const DIGIT_FIRST = /^[0-9]/;
const DIGIT_LAST = /[0-9]$/;

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
/** The value is an object with exactly these members, each a string that the member's grammar admits. */
function strings<K extends string>(v: unknown, grammar: Readonly<Record<K, (s: string) => boolean>>, extra: readonly string[] = []): v is Obj {
  if (!isObject(v)) return false;
  const names = [...Object.keys(grammar), ...extra];
  if (Object.keys(v).length !== names.length || !names.every((n) => Object.hasOwn(v, n))) return false;
  for (const [name, admits] of Object.entries(grammar) as [K, (s: string) => boolean][]) {
    const value = v[name];
    if (typeof value !== "string" || !admits(value)) return false;
  }
  return true;
}
const listOf = (v: unknown, min: number, max: number): v is unknown[] => Array.isArray(v) && v.length >= min && v.length <= max;
const oneOf = (...allowed: readonly string[]) => (s: string): boolean => allowed.includes(s);
const matches = (re: RegExp) => (s: string): boolean => re.test(s);

/**
 * Check 5: the closed schema, the grammars and the counts (section 7.1), or null. The registry returned is built from
 * the checked strings; no object of the parsed text is kept.
 */
function shapeOf(value: Obj): DomainRegistry | null {
  const root = ["type", "registryVersion", "namespaces", "tags", "reservedPrefixFamilies"];
  if (Object.keys(value).length !== root.length || !root.every((n) => Object.hasOwn(value, n))) return null;
  const { namespaces, tags, reservedPrefixFamilies } = value;
  if (!listOf(namespaces, 1, REGISTRY_LIMITS.namespacesMax) || !listOf(tags, 0, REGISTRY_LIMITS.tagsMax) || !listOf(reservedPrefixFamilies, 0, REGISTRY_LIMITS.familiesMax)) return null;
  const text = (o: Obj, name: string): string => o[name] as string;
  const outNamespaces: Namespace[] = [];
  for (const n of namespaces) {
    if (!strings(n, { prefix: matches(TAG_TEXT), owner: matches(OWNER_ID), governance: oneOf("CLOSED", "DELEGATED"), definedBy: matches(REF) })) return null;
    outNamespaces.push({ prefix: text(n, "prefix"), owner: text(n, "owner"), governance: text(n, "governance") === "CLOSED" ? "CLOSED" : "DELEGATED", definedBy: text(n, "definedBy") });
  }
  const outTags: RegisteredTag[] = [];
  for (const t of tags) {
    if (!strings(t, { tag: matches(TAG_TEXT), status: oneOf("ACTIVE", "RESERVED"), since: isVersionText })) return null;
    outTags.push({ tag: text(t, "tag"), status: text(t, "status") === "ACTIVE" ? "ACTIVE" : "RESERVED", since: text(t, "since") });
  }
  const outFamilies: PrefixFamily[] = [];
  for (const f of reservedPrefixFamilies) {
    // A head never ends, and a tail never begins, with a digit: a member's digit run is exactly the digits between them.
    const head = (s: string): boolean => LITERAL.test(s) && !DIGIT_LAST.test(s);
    const tail = (s: string): boolean => LITERAL.test(s) && !DIGIT_FIRST.test(s);
    if (!strings(f, { id: isId, owner: matches(OWNER_ID), head, variable: oneOf("DECIMAL_DIGITS"), tail }, ["assigned"])) return null;
    const assigned = f["assigned"];
    if (!listOf(assigned, 0, REGISTRY_LIMITS.assignedMax)) return null;
    const outAssigned: FamilyMember[] = [];
    for (const m of assigned) {
      if (!strings(m, { number: matches(MEMBER_NUMBER), prefix: matches(TAG_TEXT) })) return null;
      outAssigned.push({ number: text(m, "number"), prefix: text(m, "prefix") });
    }
    outFamilies.push({ id: text(f, "id"), owner: text(f, "owner"), head: text(f, "head"), variable: "DECIMAL_DIGITS", tail: text(f, "tail"), assigned: outAssigned });
  }
  return { namespaces: outNamespaces, tags: outTags, families: outFamilies };
}

const isDigit = (b: number | undefined): boolean => b !== undefined && b >= 0x30 && b <= 0x39;
function asciiText(bytes: Uint8Array, from: number, to: number): string {
  let out = "";
  for (let i = from; i < to; i++) out += String.fromCharCode(bytes[i]!);
  return out;
}
/** Numeric order of two decimal strings without leading zeros: by length, then by bytes. */
const compareMemberNumber = (a: string, b: string): number => (a.length !== b.length ? a.length - b.length : compareAscii(a, b));

/** Section 5.1: the relation of a byte string to one family. Reads each byte at most once. */
export function familyRelation(family: Pick<PrefixFamily, "head" | "tail">, bytes: Uint8Array): FamilyRelation {
  const head = utf8(family.head);
  const tail = utf8(family.tail);
  for (let i = 0; i < head.length; i++) {
    if (i >= bytes.length) return { relation: "PARTIAL" };
    if (bytes[i] !== head[i]) return { relation: "NONE" };
  }
  let end = head.length;
  while (end < bytes.length && isDigit(bytes[end])) end++;
  if (end === bytes.length) return { relation: "PARTIAL" };
  if (end === head.length) return { relation: "NONE" };
  for (let k = 0; k < tail.length; k++) {
    if (end + k >= bytes.length) return { relation: "PARTIAL" };
    if (bytes[end + k] !== tail[k]) return { relation: "NONE" };
  }
  return { relation: "MEMBER", number: asciiText(bytes, head.length, end) };
}

/** Section 5.1: the classification of a byte string against every family of the registry. */
export function classifyLeadingBytes(registry: DomainRegistry, bytes: Uint8Array): LeadingClassification {
  let partial = false;
  for (const family of registry.families) {
    const r = familyRelation(family, bytes);
    if (r.relation === "MEMBER") {
      const never = r.number.startsWith("0") || r.number.length > REGISTRY_LIMITS.numberDigits;
      const assignment: Assignment = never ? "NEVER_ASSIGNABLE" : family.assigned.some((m) => m.number === r.number) ? "ASSIGNED" : "UNASSIGNED";
      return { relation: "MEMBER", family: family.id, number: r.number, assignment };
    }
    if (r.relation === "PARTIAL") partial = true;
  }
  return partial ? { relation: "PARTIAL" } : { relation: "NONE" };
}

/** Whether the bytes are TagText (CD-1): 1 to 128 bytes, each from 0x21 to 0x7E. */
export function isTagBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 1 || bytes.length > 128) return false;
  for (const b of bytes) if (b < 0x21 || b > 0x7e) return false;
  return true;
}

/** The namespace of which the text is a proper extension, or null. Namespaces are disjoint, so at most one applies. */
function namespaceOf(registry: DomainRegistry, text: string): Namespace | null {
  return registry.namespaces.find((n) => text.length > n.prefix.length && text.startsWith(n.prefix)) ?? null;
}

/** Section 7.3: a byte string offered as a tag, against the registry. */
export function checkTag(registry: DomainRegistry, bytes: Uint8Array): TagCheck {
  if (!isTagBytes(bytes)) return { status: "MALFORMED_TAG", owner: null };
  const text = asciiText(bytes, 0, bytes.length);
  const namespace = namespaceOf(registry, text);
  const listed = registry.tags.find((t) => t.tag === text);
  if (listed !== undefined) return { status: listed.status === "ACTIVE" ? "REGISTERED_ACTIVE" : "REGISTERED_RESERVED", owner: namespace === null ? null : namespace.owner };
  if (namespace !== null && namespace.governance === "DELEGATED") return { status: "DELEGATED", owner: namespace.owner };
  return { status: "UNREGISTERED", owner: null };
}

/** Check 6: the semantic checks, code-major, each in traversal order (section 7.2). */
function semanticRefusal(r: DomainRegistry): { code: RegistryCode; pointer: string } | null {
  const refuse = (code: RegistryCode, pointer: string): { code: RegistryCode; pointer: string } => ({ code, pointer });
  const related = (text: string): boolean => r.families.some((f) => familyRelation(f, utf8(text)).relation !== "NONE");

  // NOT_SORTED: every list strictly ascending.
  for (let i = 1; i < r.namespaces.length; i++) if (compareAscii(r.namespaces[i - 1]!.prefix, r.namespaces[i]!.prefix) >= 0) return refuse("NOT_SORTED", `/namespaces/${i}`);
  for (let i = 1; i < r.tags.length; i++) if (compareAscii(r.tags[i - 1]!.tag, r.tags[i]!.tag) >= 0) return refuse("NOT_SORTED", `/tags/${i}`);
  for (let i = 0; i < r.families.length; i++) {
    if (i >= 1 && compareAscii(r.families[i - 1]!.id, r.families[i]!.id) >= 0) return refuse("NOT_SORTED", `/reservedPrefixFamilies/${i}`);
    const assigned = r.families[i]!.assigned;
    for (let j = 1; j < assigned.length; j++) {
      if (compareMemberNumber(assigned[j - 1]!.number, assigned[j]!.number) >= 0) return refuse("NOT_SORTED", `/reservedPrefixFamilies/${i}/assigned/${j}`);
    }
  }
  // NAMESPACE_ROOT (CD-5): the root, a final "/", and at least one byte between the two.
  for (let i = 0; i < r.namespaces.length; i++) {
    const p = r.namespaces[i]!.prefix;
    if (!p.startsWith(NAMESPACE_ROOT) || !p.endsWith("/") || p.length < NAMESPACE_ROOT.length + 2) return refuse("NAMESPACE_ROOT", `/namespaces/${i}`);
  }
  // NAMESPACE_OVERLAP (CD-6): in a sorted list a prefix precedes its extensions.
  for (let i = 1; i < r.namespaces.length; i++) {
    for (let j = 0; j < i; j++) if (r.namespaces[i]!.prefix.startsWith(r.namespaces[j]!.prefix)) return refuse("NAMESPACE_OVERLAP", `/namespaces/${i}`);
  }
  // TAG_OUTSIDE_NAMESPACE, then TAG_IN_DELEGATED_NAMESPACE (CD-7).
  for (let i = 0; i < r.tags.length; i++) if (namespaceOf(r, r.tags[i]!.tag) === null) return refuse("TAG_OUTSIDE_NAMESPACE", `/tags/${i}`);
  for (let i = 0; i < r.tags.length; i++) if (namespaceOf(r, r.tags[i]!.tag)!.governance === "DELEGATED") return refuse("TAG_IN_DELEGATED_NAMESPACE", `/tags/${i}`);
  // TAG_PREFIX_CONFLICT (CD-8).
  for (let i = 1; i < r.tags.length; i++) {
    for (let j = 0; j < i; j++) if (r.tags[i]!.tag.startsWith(r.tags[j]!.tag)) return refuse("TAG_PREFIX_CONFLICT", `/tags/${i}`);
  }
  // FAMILY_OVERLAP (CD-11 d).
  for (let i = 1; i < r.families.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = r.families[i]!.head;
      const b = r.families[j]!.head;
      if (a.startsWith(b) || b.startsWith(a)) return refuse("FAMILY_OVERLAP", `/reservedPrefixFamilies/${i}`);
    }
  }
  // ASSIGNMENT_MISMATCH (CD-11 a).
  for (let i = 0; i < r.families.length; i++) {
    const f = r.families[i]!;
    for (let j = 0; j < f.assigned.length; j++) {
      const m = f.assigned[j]!;
      if (m.prefix !== `${f.head}${m.number}${f.tail}`) return refuse("ASSIGNMENT_MISMATCH", `/reservedPrefixFamilies/${i}/assigned/${j}`);
    }
  }
  // RESERVED_FAMILY_CONFLICT (CD-11 e). Every tag lies under a namespace by now, so a tag related to a family has a
  // namespace related to it: checking the namespaces covers the tags.
  for (let i = 0; i < r.namespaces.length; i++) if (related(r.namespaces[i]!.prefix)) return refuse("RESERVED_FAMILY_CONFLICT", `/namespaces/${i}`);
  return null;
}

/** Checks 4 to 6 over a parsed value. */
export function admitRegistryValue(value: unknown): RegistryAdmission {
  if (!isObject(value)) return { ok: false, code: "NOT_AN_OBJECT", pointer: "" };
  if (value["type"] !== REGISTRY_TYPE) return { ok: false, code: "WRONG_TYPE", pointer: "/type" };
  if (value["registryVersion"] !== REGISTRY_VERSION) return { ok: false, code: "UNSUPPORTED_VERSION", pointer: "/registryVersion" };
  const registry = shapeOf(value);
  if (registry === null) return { ok: false, code: "MALFORMED", pointer: null };
  const refusal = semanticRefusal(registry);
  if (refusal !== null) return { ok: false, ...refusal };
  return { ok: true, registry };
}

/** Section 7.2, checks 1 to 6, over the bytes of a registry file. */
export function admitRegistryBytes(bytes: Uint8Array): RegistryAdmission {
  if (bytes.length > REGISTRY_LIMITS.registryTextBytes) return { ok: false, code: "REGISTRY_TOO_LARGE", pointer: null };
  const decoded = decodeText(bytes);
  if (!decoded.ok) return { ok: false, code: decoded.code, pointer: null };
  const parsed = parseJsonText(decoded.text, REGISTRY_LIMITS.nestingDepth);
  if (!parsed.ok) return { ok: false, code: parsed.code, pointer: null };
  return admitRegistryValue(parsed.value);
}
