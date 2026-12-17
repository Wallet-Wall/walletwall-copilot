/**
 * Expectation admission (section 13): the argument value (EP-3, class E3) and the sums-file text (classes E2 to E4,
 * EP-4 and EP-5). The meaning of a value is fixed by the operation, never by the value (EP-2): a value of another length
 * is refused, never tried as another algorithm. No function here returns or reports the expected value except the
 * admitted digest, which the caller compares and never emits (EP-8). Pure.
 */

import { decodeText, scalarLength } from "./text.ts";
import type { ExpectationClass, FindingCode, Reason } from "./vocabulary.ts";

export interface ExpectationError {
  readonly class: ExpectationClass;
  readonly code: FindingCode;
  readonly reason: Reason | null;
}
export type ExpectationAdmission = { ok: true; digest: string } | { ok: false; error: ExpectationError };
export type Platform = "POSIX" | "WINDOWS";

const HEX_CHAR = /^[0-9a-f]$/;
const malformed = (reason: Reason): ExpectationAdmission => ({ ok: false, error: { class: "E3", code: "EXPECTATION_MALFORMED", reason } });

/** EP-3: exactly 128 characters from 0123456789abcdef; DIGEST_LENGTH before DIGEST_CHARACTER. */
export function admitArgumentValue(value: string): ExpectationAdmission {
  if (scalarLength(value) !== 128) return malformed("DIGEST_LENGTH");
  if (![...value].every((c) => HEX_CHAR.test(c))) return malformed("DIGEST_CHARACTER");
  return { ok: true, digest: value };
}

/** EP-4 and EP-5 over the bytes acquisition read (E0 and E1 were enforced there). */
export function admitSumsBytes(bytes: Uint8Array, pathArgument: string, platform: Platform): ExpectationAdmission {
  const decoded = decodeText(bytes);
  if (!decoded.ok) return { ok: false, error: { class: "E2", code: decoded.code, reason: null } };
  const text = decoded.text;
  // LINE_COUNT: exactly one LF, as the last character.
  if (!text.endsWith("\n") || text.indexOf("\n") !== text.length - 1) return malformed("LINE_COUNT");
  if (text.includes("\r")) return malformed("CARRIAGE_RETURN");
  const line = [...text.slice(0, -1)];
  if (line[0] === "\\") return malformed("ESCAPED_NAME");
  const space = line.indexOf(" ");
  const digestChars = space < 0 ? line : line.slice(0, space);
  if (digestChars.length !== 128) return malformed("DIGEST_LENGTH");
  if (!digestChars.every((c) => HEX_CHAR.test(c))) return malformed("DIGEST_CHARACTER");
  const sep = line.slice(128, 130).join("");
  if (sep !== "  " && sep !== " *") return malformed("SEPARATOR");
  const name = line.slice(130);
  if (name.length === 0) return malformed("NAME_EMPTY");
  if (!name.every((c) => c >= " " && c <= "~")) return malformed("NAME_CHARACTER");
  // EP-5: last components, byte-equal (the name is ASCII here, so string equality is byte equality).
  if (lastComponent(name.join(""), "POSIX") !== lastComponent(pathArgument, platform)) {
    return { ok: false, error: { class: "E4", code: "EXPECTATION_NAME_MISMATCH", reason: null } };
  }
  return { ok: true, digest: digestChars.join("") };
}

/** The characters after the last separator ("/", and on Windows also "\"), or all of them. */
export function lastComponent(path: string, platform: Platform): string {
  let cut = path.lastIndexOf("/");
  if (platform === "WINDOWS") cut = Math.max(cut, path.lastIndexOf("\\"));
  return path.slice(cut + 1);
}
