/**
 * The fingerprint of a sealed offer, worked out in the bidder's own browser.
 *
 * What is fingerprinted is a record of five named values, in this order:
 * `bidder`, `code`, `contract`, `number` and `price`, written the way the
 * network itself writes every value (XDR). Each value is written with its kind,
 * and a text with its length, so two different offers are never written the
 * same way. The contract writes the very same record (`HiddenOffer` in
 * `contracts/tender/src/lib.rs`): change both together, and the example that
 * both tests hold.
 *
 * The bidder, the contract and the request's number are in it, so a copied
 * fingerprint opens for no other wallet, request or published contract.
 */

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { Sha256 } from '../fingerprint/sha256.ts';
import { isAccountAddress, isContractAddress } from '../stellar/network.ts';
import { isPrice } from '../stellar/tender.ts';

import { isOpeningCode, keptLines, readOpeningLine } from './opening-code.ts';
import type { Kept, KeptFor } from './opening-code.ts';

/** Everything that is sealed in one envelope: whose offer it is and for what, its price and its code. */
export type HiddenOffer = KeptFor & Kept;

/** The bytes that are fingerprinted, or `null` for an offer that the contract would never open. */
export function writtenOffer({ contractId, bidder, number, price, code }: HiddenOffer): Uint8Array | null {
  if (!isContractAddress(contractId) || !isAccountAddress(bidder)) return null;
  if (!Number.isInteger(number) || number < 1 || number > 4_294_967_295) return null;
  if (!isPrice(price) || !isOpeningCode(code)) return null;
  const named = (name: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });
  return xdr.ScVal.scvMap([
    named('bidder', new Address(bidder).toScVal()),
    named('code', xdr.ScVal.scvString(code)),
    named('contract', new Address(contractId).toScVal()),
    named('number', xdr.ScVal.scvU32(number)),
    named('price', nativeToScVal(price, { type: 'i128' })),
  ]).toXDR();
}

/**
 * The offer's fingerprint, 64 characters, for `sealOffer`; `null` for an offer
 * that could be sealed and then never opened, such as one with a short code.
 */
export function fingerprintOfOffer(offer: HiddenOffer): string | null {
  const written = writtenOffer(offer);
  return written === null ? null : new Sha256().add(written).end();
}

/**
 * The line kept in this browser that opens the offer sealed with `fingerprint`,
 * or `null`. A wallet that replaced its offer has more than one line, and only
 * the fingerprint in the contract tells which one counts.
 */
export function keptOffer(about: KeptFor, fingerprint: string): Kept | null {
  return keptLines(about).find((kept) => fingerprintOfOffer({ ...about, ...kept }) === fingerprint) ?? null;
}

/**
 * What a pasted or typed line is for the offer sealed with `fingerprint`: the
 * price and code that open it, `not-whole` when it is no opening line, or
 * `another` when it opens something else. Worked out here, so nothing is sent.
 */
export function offerFromLine(about: KeptFor, fingerprint: string, line: string): Kept | 'not-whole' | 'another' {
  const kept = readOpeningLine(line);
  if (kept === null) return 'not-whole';
  return fingerprintOfOffer({ ...about, ...kept }) === fingerprint ? kept : 'another';
}
