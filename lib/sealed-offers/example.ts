/**
 * One worked example: an offer whose fingerprint this app and its contract both
 * work out in their tests, and two more offers for the same request, which the
 * example on the page shows beside it. The wallets and the contract are made of
 * one repeated byte, so they are nobody's.
 */

import { StrKey } from '@stellar/stellar-sdk';

import type { HiddenOffer } from './fingerprint.ts';

const repeated = (byte: number) => Buffer.alloc(32, byte);

export const EXAMPLE_OFFER: HiddenOffer = Object.freeze({
  contractId: StrKey.encodeContract(repeated(9)),
  bidder: StrKey.encodeEd25519PublicKey(repeated(7)),
  number: 3,
  /** 125.5 test XLM. */
  price: BigInt(1_255_000_000),
  code: 'K7QF9TRM2XWD4HJNB6VS8PYA',
});

export const EXAMPLE_FINGERPRINT = 'd13927998af2347b1435420b49a7dab91fe2023f85410eda1b4eea1d969195f6';

/** Two other wallets' offers for the same request, sealed before this one: 140 and 118 test XLM. */
export const EXAMPLE_OTHERS: readonly [HiddenOffer, HiddenOffer] = Object.freeze([
  Object.freeze({ ...EXAMPLE_OFFER, bidder: StrKey.encodeEd25519PublicKey(repeated(5)), price: BigInt(1_400_000_000), code: 'Q4ZC71NHX8TJ5WPE2RGK0VMD' }),
  Object.freeze({ ...EXAMPLE_OFFER, bidder: StrKey.encodeEd25519PublicKey(repeated(6)), price: BigInt(1_180_000_000), code: '9BWY3GKS6DM1FVQ8XHTA4C7R' }),
]);
