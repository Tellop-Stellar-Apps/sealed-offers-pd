/**
 * What a bidder seals and keeps (`lib/sealed-offers/`): the bytes and the
 * fingerprint of the worked example that the contract's test holds too, what is
 * refused before it is sealed, and the line that opens the offer later.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';

import { StrKey } from '@stellar/stellar-sdk';

import { EXAMPLE_FINGERPRINT, EXAMPLE_OFFER, EXAMPLE_OTHERS } from '../lib/sealed-offers/example.ts';
import { fingerprintOfOffer, keptOffer, writtenOffer } from '../lib/sealed-offers/fingerprint.ts';
import { CODE_LENGTH, isOpeningCode, keepLine, keptLines, newOpeningCode, openingLine, outlastsThePage, readOpeningLine } from '../lib/sealed-offers/opening-code.ts';
import { CODE_LEAST_BYTES, CODE_MOST_BYTES, HIGHEST_PRICE } from '../lib/stellar/tender.ts';
import { WALLET } from './fixtures/stellar/fake-network.mjs';

/** `contracts/tender/src/test.rs` holds the same example: these are typed in both. */
const WRITTEN = [
  '000000110000000100000005',
  '0000000f000000066269646465720000',
  '000000120000000000000000',
  '0707070707070707070707070707070707070707070707070707070707070707',
  '0000000f00000004636f6465',
  '0000000e000000184b3751463954524d3258574434484a4e4236565338505941',
  '0000000f00000008636f6e7472616374',
  '0000001200000001',
  '0909090909090909090909090909090909090909090909090909090909090909',
  '0000000f000000066e756d6265720000',
  '0000000300000003',
  '0000000f000000057072696365000000',
  '0000000a0000000000000000000000004acdc7c0',
];
const FINGERPRINT = 'd13927998af2347b1435420b49a7dab91fe2023f85410eda1b4eea1d969195f6';
const LINE = '125.5 · K7QF-9TRM-2XWD-4HJN-B6VS-8PYA';

const about = { contractId: EXAMPLE_OFFER.contractId, number: 3, bidder: EXAMPLE_OFFER.bidder };
const kept = { price: BigInt(1_255_000_000), code: 'K7QF9TRM2XWD4HJNB6VS8PYA' };

afterEach(() => {
  delete globalThis.window;
});

/** A browser that keeps things, or one that refuses to. */
function browser(refuses = false) {
  const held = new Map();
  const no = () => {
    throw new DOMException('refused', 'SecurityError');
  };
  const localStorage = refuses ? { getItem: no, setItem: no } : { getItem: (name) => held.get(name) ?? null, setItem: (name, text) => held.set(name, text) };
  globalThis.window = { localStorage };
  return held;
}

test('the worked example is written and fingerprinted as in the contract’s test', () => {
  assert.deepEqual(EXAMPLE_OFFER, { ...about, ...kept });
  const written = writtenOffer(EXAMPLE_OFFER);
  assert.equal(Buffer.from(written).toString('hex'), WRITTEN.join(''));
  assert.equal(fingerprintOfOffer(EXAMPLE_OFFER), FINGERPRINT);
  assert.equal(EXAMPLE_FINGERPRINT, FINGERPRINT);
  assert.equal(createHash('sha256').update(written).digest('hex'), FINGERPRINT);

  const source = readFileSync(new URL('../contracts/tender/src/test.rs', import.meta.url), 'utf8');
  for (const part of [...WRITTEN, FINGERPRINT, kept.code]) assert.ok(source.includes(`"${part}"`), part);
});

test('the example’s two other offers are ones the contract would open', () => {
  assert.deepEqual(EXAMPLE_OTHERS.map((offer) => openingLine(offer).split(' · ')[0]), ['140', '118']);
  const all = [EXAMPLE_OFFER, ...EXAMPLE_OTHERS];
  assert.equal(new Set(all.map(({ bidder }) => bidder)).size, 3);
  assert.equal(new Set(all.map(fingerprintOfOffer)).size, 3);
  assert.ok(all.every((offer) => fingerprintOfOffer(offer) !== null));
});

test('any other wallet, contract, request, price or code has another fingerprint', () => {
  const others = [
    { bidder: WALLET.publicKey() },
    { contractId: StrKey.encodeContract(Buffer.alloc(32, 8)) },
    { number: 4 },
    { price: kept.price + BigInt(1) },
    { code: 'K7QF9TRM2XWD4HJNB6VS8PYB' },
  ];
  const seen = new Set([FINGERPRINT, ...others.map((other) => fingerprintOfOffer({ ...EXAMPLE_OFFER, ...other }))]);
  assert.equal(seen.size, others.length + 1);
});

test('an offer that the contract would never open has no fingerprint', () => {
  const fingerprint = (changed) => fingerprintOfOffer({ ...EXAMPLE_OFFER, ...changed });
  for (const [what, changed] of [
    ['no contract', { contractId: EXAMPLE_OFFER.bidder }],
    ['no wallet', { bidder: EXAMPLE_OFFER.contractId }],
    ['number 0', { number: 0 }],
    ['half a number', { number: 1.5 }],
    ['a number too large', { number: 4_294_967_296 }],
    ['price 0', { price: BigInt(0) }],
    ['a price below 0', { price: BigInt(-1) }],
    ['a price too high', { price: HIGHEST_PRICE + BigInt(1) }],
    ['a price that is no bigint', { price: 125.5 }],
    ['no code', { code: '' }],
    ['a short code', { code: kept.code.slice(1) }],
    ['a long code', { code: `${kept.code}0` }],
    ['a code with dashes', { code: 'K7QF-9TRM-2XWD-4HJN-B6VS-8PYA' }],
    ['small letters', { code: kept.code.toLowerCase() }],
    ['a letter that is left out', { code: `${kept.code.slice(1)}U` }],
  ]) {
    assert.equal(fingerprint(changed), null, what);
  }
  for (const changed of [{ number: 1 }, { number: 4_294_967_295 }, { price: BigInt(1) }, { price: HIGHEST_PRICE }]) {
    assert.match(fingerprint(changed), /^[0-9a-f]{64}$/u);
  }
});

test('a code is 24 letters and digits, 120 random bits, inside what the contract takes', () => {
  assert.ok(CODE_LENGTH >= CODE_LEAST_BYTES && CODE_LENGTH <= CODE_MOST_BYTES);
  const seen = Array.from({ length: 2000 }, newOpeningCode);
  assert.ok(seen.every(isOpeningCode));
  assert.equal(new Set(seen).size, seen.length);
  // 48,000 letters out of 32, about 1,500 of each: none is missing, and none comes much more often.
  const counts = new Map();
  for (const letter of seen.join('')) counts.set(letter, (counts.get(letter) ?? 0) + 1);
  assert.equal(counts.size, 32);
  for (const [letter, count] of counts) assert.ok(count > 1200 && count < 1800, `${letter} ${count}`);
});

test('every random byte is used, five bits of each', (context) => {
  const asked = [];
  context.mock.method(globalThis.crypto, 'getRandomValues', (bytes) => {
    asked.push(bytes.length);
    return bytes.map((_, at) => at * 11);
  });
  const letters = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  assert.equal(newOpeningCode(), Array.from({ length: 24 }, (_, at) => letters[(at * 11) % 32]).join(''));
  assert.deepEqual(asked, [24]);
});

test('the line to keep is read back as it was written, whatever was done to it on the way', () => {
  assert.equal(openingLine(kept), LINE);
  for (const line of [
    LINE,
    `  ${LINE}\n`,
    LINE.toLowerCase(),
    '125,5 · K7QF-9TRM-2XWD-4HJN-B6VS-8PYA',
    '125.50 K7QF9TRM2XWD4HJNB6VS8PYA',
    '125.5·K7QF 9TRM 2XWD 4HJN B6VS 8PYA',
    '125.5 · K7QF-9TRM-\n2XWD-4HJN-B6VS-8PYA',
  ]) {
    assert.deepEqual(readOpeningLine(line), kept, line);
  }
  assert.deepEqual(readOpeningLine('7 · oOiI-lL00-1111-0000-1111-0000'), { price: BigInt(70_000_000), code: '001111001111000011110000' });
  for (const price of [BigInt(1), HIGHEST_PRICE]) {
    const offer = { price, code: newOpeningCode() };
    assert.deepEqual(readOpeningLine(openingLine(offer)), offer);
  }
});

test('a line with no price, no whole code or anything else is not read', () => {
  for (const line of [
    '',
    'K7QF-9TRM-2XWD-4HJN-B6VS-8PYA',
    '125.5',
    '125.5 · K7QF-9TRM-2XWD-4HJN-B6VS-8PY',
    '125.5 · K7QF-9TRM-2XWD-4HJN-B6VS-8PYA0',
    '125.5 · K7QF-9TRM-2XWD-4HJN-B6VS-8PYU',
    '125.5K7QF-9TRM-2XWD-4HJN-B6VS-8PYA',
    '0 · K7QF-9TRM-2XWD-4HJN-B6VS-8PYA',
    '-5 · K7QF-9TRM-2XWD-4HJN-B6VS-8PYA',
    '1000000000.0000001 · K7QF-9TRM-2XWD-4HJN-B6VS-8PYA',
    `${LINE} ${LINE}`,
  ]) {
    assert.equal(readOpeningLine(line), null, line);
  }
});

test('a browser keeps a line for one contract, request and wallet', () => {
  browser();
  assert.deepEqual(keptLines(about), []);
  assert.equal(keepLine(about, kept), true);
  assert.deepEqual(keptLines(about), [kept]);
  for (const other of [{ number: 4 }, { bidder: 'another wallet' }, { contractId: 'another contract' }]) {
    assert.deepEqual(keptLines({ ...about, ...other }), []);
  }
  assert.deepEqual(keptOffer(about, FINGERPRINT), kept);
  assert.equal(keptOffer({ ...about, number: 4 }, FINGERPRINT), null);
});

test('a new line never pushes out the one that still opens the sealed offer', () => {
  browser();
  const second = { price: BigInt(5), code: newOpeningCode() };
  keepLine(about, kept);
  keepLine(about, second);
  assert.deepEqual(keptLines(about), [second, kept]);
  // The second seal never arrived: the contract still holds the first fingerprint.
  assert.deepEqual(keptOffer(about, FINGERPRINT), kept);
  assert.deepEqual(keptOffer(about, fingerprintOfOffer({ ...about, ...second })), second);
  assert.equal(keptOffer(about, '0'.repeat(64)), null);
});

test('a browser that keeps nothing says so, and anything unreadable in it is passed over', () => {
  browser(true);
  // Another request's number: what the open page holds lasts as long as the page, here as long as this file runs.
  const here = { ...about, number: 9 };
  const sealed = fingerprintOfOffer({ ...here, ...kept });
  assert.equal(keptOffer(here, sealed), null);
  assert.equal(keepLine(here, kept), false);
  const second = { price: BigInt(5), code: newOpeningCode() };
  assert.equal(keepLine(here, second), false);
  assert.deepEqual(keptLines(here), [second, kept], 'the open page still holds both lines');
  assert.deepEqual(keptOffer(here, sealed), kept);
  assert.equal(outlastsThePage(here, kept), false);

  const held = browser();
  assert.equal(keepLine(about, kept) && outlastsThePage(about, kept), true);
  assert.equal(outlastsThePage(about, { ...kept, price: BigInt(5) }), false);
  held.clear();
  keepLine(about, kept);
  const [[name, text]] = held;
  held.set(name, `not a line\n${text}\n`);
  assert.deepEqual(keptLines(about), [kept]);
});
