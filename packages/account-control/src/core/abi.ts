/**
 * Strict hexadecimal and ABI decoding of the few shapes the reader needs. A value that is not exactly the expected
 * shape decodes to null: nothing is trimmed, padded, defaulted or guessed, so a malformed reading can never stand
 * for a well-formed one. Addresses are folded to lower case; EIP-55 checksums are not verified. Pure.
 */

import { LIMITS } from "./vocabulary.ts";

const DATA_RE = /^0x(?:[0-9a-f]{2})*$/;
const QUANTITY_RE = /^0x(?:0|[1-9a-f][0-9a-f]*)$/;
const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const DECIMAL_RE = /^(?:0|[1-9][0-9]{0,19})$/;
const WORD = 64;
const ZERO_PAD = "0".repeat(24);

/** Byte data: "0x" and an even number of hex digits, within the size limit. The prefix has one spelling; digits are folded. */
export function hexData(value: unknown): string | null {
  if (typeof value !== "string" || value.length > LIMITS.hexChars + 2 || !value.startsWith("0x")) return null;
  const lower = value.toLowerCase();
  return DATA_RE.test(lower) ? lower : null;
}

/** A JSON-RPC quantity: "0x0", or "0x" and hex digits with no leading zero, at most 256 bits. */
export function quantity(value: unknown): bigint | null {
  if (typeof value !== "string" || value.length > 66 || !value.startsWith("0x")) return null;
  const lower = value.toLowerCase();
  return QUANTITY_RE.test(lower) ? BigInt(lower) : null;
}

export function address(value: unknown): string | null {
  if (typeof value !== "string" || value.length !== 42 || !value.startsWith("0x")) return null;
  const lower = value.toLowerCase();
  return ADDRESS_RE.test(lower) ? lower : null;
}

/** An unsigned decimal string of at most 20 digits with no leading zero, as a command line gives a chain id or a block. */
export function decimal(value: unknown): bigint | null {
  return typeof value === "string" && DECIMAL_RE.test(value) ? BigInt(value) : null;
}

export const toQuantity = (n: bigint): string => `0x${n.toString(16)}`;
export const padAddress = (a: string): string => ZERO_PAD + a.slice(2);
export const padUint = (n: bigint): string => n.toString(16).padStart(WORD, "0");

function words(value: unknown): string[] | null {
  const data = hexData(value);
  if (data === null || data.length === 2 || (data.length - 2) % WORD !== 0) return null;
  const out: string[] = [];
  for (let i = 2; i < data.length; i += WORD) out.push(data.slice(i, i + WORD));
  return out;
}

const uintOf = (word: string): bigint => BigInt(`0x${word}`);
const addressOf = (word: string): string | null => (word.startsWith(ZERO_PAD) ? `0x${word.slice(24)}` : null);

/** One 32-byte word as an unsigned integer. */
export function decodeUint(value: unknown): bigint | null {
  const w = words(value);
  return w?.length === 1 ? uintOf(w[0]!) : null;
}

/** One 32-byte word whose upper twelve bytes are zero, as an address. Also the shape of a storage slot holding one. */
export function decodeAddressWord(value: unknown): string | null {
  const w = words(value);
  return w?.length === 1 ? addressOf(w[0]!) : null;
}

function addressList(w: readonly string[], lengthAt: number, limit: number): string[] | null {
  const lengthWord = w[lengthAt];
  if (lengthWord === undefined) return null;
  const n = uintOf(lengthWord);
  if (n > BigInt(limit) || w.length !== lengthAt + 1 + Number(n)) return null;
  const out: string[] = [];
  for (let i = lengthAt + 1; i < w.length; i++) {
    const a = addressOf(w[i]!);
    if (a === null) return null;
    out.push(a);
  }
  return out;
}

/** The return data of a function returning `address[]`: one offset word of 0x20, a length, then exactly that many address words. */
export function decodeAddressArray(value: unknown, limit: number): string[] | null {
  const w = words(value);
  if (w === null || w.length < 2 || uintOf(w[0]!) !== 32n) return null;
  return addressList(w, 1, limit);
}

/** The return data of a function returning `(address[] array, address next)`: an offset word of 0x40, `next`, then the array. */
export function decodeAddressPage(value: unknown, limit: number): { addresses: string[]; next: string } | null {
  const w = words(value);
  if (w === null || w.length < 3 || uintOf(w[0]!) !== 64n) return null;
  const next = addressOf(w[1]!);
  const addresses = addressList(w, 2, limit);
  return next === null || addresses === null ? null : { addresses, next };
}

/** The return data of a function returning `string`, admitted only as printable ASCII of at most `maxBytes` with zero padding. */
export function decodeAsciiString(value: unknown, maxBytes: number): string | null {
  const w = words(value);
  if (w === null || w.length < 2 || uintOf(w[0]!) !== 32n) return null;
  const length = uintOf(w[1]!);
  if (length > BigInt(maxBytes)) return null;
  const n = Number(length);
  if (w.length !== 2 + Math.ceil(n / 32)) return null;
  const body = w.slice(2).join("");
  if (!/^0*$/.test(body.slice(n * 2))) return null;
  let text = "";
  for (let i = 0; i < n * 2; i += 2) {
    const code = Number.parseInt(body.slice(i, i + 2), 16);
    if (code < 0x20 || code > 0x7e) return null;
    text += String.fromCharCode(code);
  }
  return text;
}
