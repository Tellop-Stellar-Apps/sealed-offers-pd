/**
 * The opening code of a sealed offer: made, written, read and kept in the
 * bidder's own browser, and never sent to this app's server.
 *
 * A price is easy to guess, so the code alone keeps it hidden: anyone who tries
 * every price against a fingerprint must try every code too. It is 24 letters
 * and digits out of 32, chosen by the browser's random numbers: 120 random bits,
 * more than all the computers in the world can try.
 *
 * Without its code an offer can never be opened, by anyone. So the price and the
 * code together are one line of text, "125.5 · K7QF-9TRM-…", that the person
 * keeps, and this browser keeps too when it can.
 */

import { formatTestMoney, toStroops } from '../stellar/network.ts';
import { isPrice } from '../stellar/tender.ts';

/** 32 letters and digits; I, L, O and U are left out, for they are misread. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 24;
const CODE = /^[0-9A-HJKMNP-TV-Z]{24}$/u;

/** Whether `code` is a whole opening code, as it is fingerprinted: capital letters and no dashes. */
export function isOpeningCode(code: unknown): code is string {
  return typeof code === 'string' && CODE.test(code);
}

/** A new code for one offer. Make another one for every offer, also when it replaces one. */
export function newOpeningCode(): string {
  // 256 is eight times 32, so every letter is as likely as any other.
  return Array.from(crypto.getRandomValues(new Uint8Array(CODE_LENGTH)), (byte) => LETTERS[byte % 32]).join('');
}

/** What a bidder keeps to open an offer later. */
export type Kept = {
  /** In the test money's smallest units. */
  readonly price: bigint;
  /** As {@link isOpeningCode} has it, with no dashes. */
  readonly code: string;
};

/** The one line to copy and keep. The price has a point before its decimals in every language, so the line reads the same everywhere. */
export function openingLine({ price, code }: Kept): string {
  return `${formatTestMoney(price)} · ${code.match(/.{4}/gu)?.join('-') ?? code}`;
}

/** The price, a gap or a dot between, and the code with or without its dashes. */
const LINE = /^([0-9]+(?:[.,][0-9]{1,7})?)(?:\s*·\s*|\s+)([0-9a-z\s-]+)$/iu;

/**
 * The price and code in a line that a person pasted or typed, or `null`. Small
 * letters, other gaps and a decimal comma are fine, and so are O for 0 and I or L for 1.
 */
export function readOpeningLine(line: string): Kept | null {
  const match = LINE.exec(line.trim());
  if (match === null) return null;
  const price = toStroops(match[1].replace(',', '.'));
  const code = match[2].replace(/[\s-]/gu, '').toUpperCase().replace(/O/gu, '0').replace(/[IL]/gu, '1');
  return isPrice(price) && isOpeningCode(code) ? { price, code } : null;
}

/* ------------------------------------------------------------------------ */
/* Kept in this browser                                                     */
/* ------------------------------------------------------------------------ */

/** The offer a line belongs to: the published contract, the request's number and the bidder's wallet. */
export type KeptFor = { readonly contractId: string; readonly number: number; readonly bidder: string };

const placeFor = ({ contractId, number, bidder }: KeptFor) => `sealed-offers.kept.${contractId}.${number}.${bidder}`;

/** Lines that this browser refused to keep: they last until the page is closed. */
const notKept = new Map<string, string>();

function stored(name: string): string {
  try {
    return window.localStorage.getItem(name) ?? '';
  } catch {
    return '';
  }
}

const linesIn = (text: string) => text.split('\n').map(readOpeningLine).filter((kept) => kept !== null);

/** Every line this browser keeps, or this open page still holds, for one wallet and one request, newest first. */
export function keptLines(about: KeptFor): readonly Kept[] {
  const name = placeFor(about);
  return [...linesIn(notKept.get(name) ?? ''), ...linesIn(stored(name))];
}

/** Whether the browser itself keeps this line, so that it is still there after the page is closed. */
export function outlastsThePage(about: KeptFor, kept: Kept): boolean {
  return linesIn(stored(placeFor(about))).some(({ price, code }) => price === kept.price && code === kept.code);
}

/**
 * Keeps one more line, before its offer is sealed. The older lines stay: a new
 * seal can fail, and then the old line is still the one that opens the offer.
 * Answers false when this browser keeps nothing: the line then lasts only until
 * the page is closed, and the person's own copy is the one that counts.
 */
export function keepLine(about: KeptFor, kept: Kept): boolean {
  const name = placeFor(about);
  const joined = (older: string) => [kept, ...linesIn(older)].map(openingLine).join('\n');
  try {
    window.localStorage.setItem(name, joined(stored(name)));
    return true;
  } catch {
    notKept.set(name, joined(notKept.get(name) ?? ''));
    return false;
  }
}
