/** What the stand-in test network answers to this app's own questions; `state.landed` names the calls that went through. */

import { xdr } from '@stellar/stellar-sdk';

import { FRIEND, scAddress, scI128, scState, scU64, testAccount } from '../stellar/fake-network.mjs';

export const u32 = (value) => xdr.ScVal.scvU32(value);
export const text = (value) => xdr.ScVal.scvString(value);
export const list = (values) => xdr.ScVal.scvVec(values);
/** A record as a contract answers it: its names in order. */
export const record = (fields) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: fields[name] })),
  );
export const XLM = BigInt(10_000_000);
export const times = (state, name) => state.landed.filter((landed) => landed === name).length;

export const ADA = FRIEND.publicKey();
export const BORA = testAccount(5).publicKey();
export const BUYER = testAccount(4).publicKey();
export const NOW = 1_798_100_000;
export const HOUR = 3_600;
/** The fingerprint whose 32 bytes are all `byte`, as the contract answers it. */
export const sealedAs = (byte) => xdr.ScVal.scvBytes(Buffer.alloc(32, byte));

/** The buyer's desk, with two requests so far, as the contract gives it. */
export const overviewAnswer = (changed = {}) => record({ owner: scAddress(BUYER), request_count: u32(2), now: scU64(NOW), ...changed });

/** Request 2 in its opening time: two offers of three are open, and Ada's is the best. */
export const requestAnswer = (changed = {}) =>
  record({
    number: u32(2),
    title: text('Paint the club room'),
    asked_at: scU64(NOW - 49 * HOUR),
    sealing_ends: scU64(NOW - HOUR),
    opening_ends: scU64(NOW + 23 * HOUR),
    part: scState('Opening'),
    offer_count: u32(3),
    opened_count: u32(2),
    best_bidder: scAddress(ADA),
    best_price: scI128(BigInt(120) * XLM),
    ...changed,
  });

/** The same request while offers are still being sealed. */
export const sealingAnswer = (changed = {}) =>
  requestAnswer({
    asked_at: scU64(NOW - HOUR),
    sealing_ends: scU64(NOW + 47 * HOUR),
    opening_ends: scU64(NOW + 71 * HOUR),
    part: scState('Sealing'),
    opened_count: u32(0),
    best_bidder: xdr.ScVal.scvVoid(),
    best_price: xdr.ScVal.scvVoid(),
    ...changed,
  });

/** One offer, still closed. */
export const offerAnswer = (changed = {}) => record({ bidder: scAddress(ADA), fingerprint: sealedAs(0xab), price: scI128(0), ...changed });
