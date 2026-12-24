/**
 * The app's calls to its tender contract (`lib/stellar/tender.ts`), against the
 * kit's stand-in networks. Nothing reaches the network.
 *
 * Held here: each reading is one read-only call whose answer is checked part by
 * part; a seal sends the fingerprint and never the price or the code; what the
 * contract would refuse by its size never reaches the wallet; refusals keep
 * their numbers; a slow network never sends a second change.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { scValToNative, xdr } from '@stellar/stellar-sdk';

import { ADA, BORA, BUYER, HOUR, NOW, XLM, list, offerAnswer, overviewAnswer, requestAnswer, sealedAs, sealingAnswer, text, times, u32 } from './fixtures/press/answers.mjs';
import { browser, standInNetwork } from './fixtures/press/page.mjs';
import {
  CONTRACT_ID,
  ENDPOINTS,
  WALLET,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scI128,
  scState,
  scU64,
  simulationError,
  simulationSuccess,
  testAccount,
} from './fixtures/stellar/fake-network.mjs';

const { CODE_LEAST_BYTES, CODE_MOST_BYTES, HIGHEST_PRICE, HOURS_MOST, OFFERS_MOST, TENDER_REFUSALS, TITLE_MOST_BYTES, isTitle, openOffer, openRequest, readBoard, readCurrent, readOffers, readOverview, readRequest, sealOffer } =
  await import('../lib/stellar/tender.ts');

const ME = WALLET.publicKey();
const NOTHING = xdr.ScVal.scvVoid();
const FINGERPRINT = 'ab'.repeat(32);
const CODE = 'K7QF9TRM2XWD4HJNB6VS8PYA';
const UNEXPECTED = { ok: false, reason: 'unexpected-answer' };
const INVALID = { ok: false, reason: 'invalid-value' };

/** Runs `check` on a network that answers every trial run by `answer(call)`, and gives the calls it was asked. */
async function onNetwork(answer, check) {
  const network = installFakeNetwork();
  const asked = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(WALLET));
  network.rpc('simulateTransaction', ({ transaction }) => {
    const call = invocationOf(readBack(transaction));
    asked.push({ name: call.name, args: call.args.map(scValToNative) });
    const value = answer(call);
    return value instanceof xdr.ScVal ? simulationSuccess(value) : value;
  });
  try {
    await check(network);
  } finally {
    network.restore();
  }
  assert.deepEqual(network.unexpected, []);
  return asked;
}

/** `read` answers `unexpected-answer` for each wrong part of an answer. */
async function refusesEach(read, make, wrong) {
  for (const [name, values] of Object.entries(wrong)) {
    for (const [at, value] of values.entries()) {
      await onNetwork(() => make({ [name]: value }), async () => assert.deepEqual(await read(), UNEXPECTED, `${name} ${at}`));
    }
  }
}

test('the contract and this file agree on every limit and every refusal number', () => {
  const source = readFileSync(new URL('../contracts/tender/src/lib.rs', import.meta.url), 'utf8');
  const limit = (name) => BigInt(new RegExp(`const ${name}: \\w+ = ([\\d_ *]+);`, 'u').exec(source)[1].replaceAll('_', '').split('*').reduce((one, other) => BigInt(one) * BigInt(other), BigInt(1)));
  assert.deepEqual(
    ['MOST_TITLE_BYTES', 'MOST_HOURS', 'MOST_OFFERS', 'LEAST_CODE_BYTES', 'MOST_CODE_BYTES', 'HIGHEST_PRICE'].map(limit),
    [TITLE_MOST_BYTES, HOURS_MOST, OFFERS_MOST, CODE_LEAST_BYTES, CODE_MOST_BYTES, HIGHEST_PRICE].map(BigInt),
  );
  const refusals = [...source.matchAll(/^ {4}([A-Z]\w+) = (9\d\d),$/gmu)].map(([, name, number]) => [name[0].toLowerCase() + name.slice(1), Number(number)]);
  assert.equal(refusals.length, 16);
  assert.deepEqual(Object.fromEntries(refusals), { ...TENDER_REFUSALS });
});

test('the overview is one reading, in the page’s own names', async () => {
  const asked = await onNetwork(() => overviewAnswer(), async () => {
    assert.deepEqual(await readOverview(CONTRACT_ID, ENDPOINTS), { ok: true, overview: { owner: BUYER, requestCount: 2, now: NOW } });
  });
  assert.deepEqual(asked, [{ name: 'overview', args: [] }]);
  await refusesEach(() => readOverview(CONTRACT_ID, ENDPOINTS), overviewAnswer, { owner: [text('a wallet')], request_count: [NOTHING, scU64(2)], now: [u32(NOW), scU64('18446744073709551615')] });
  await onNetwork(() => NOTHING, async () => assert.deepEqual(await readOverview(CONTRACT_ID, ENDPOINTS), UNEXPECTED));
});

test('a request in each of its parts is one reading', async () => {
  const opening = {
    number: 2,
    title: 'Paint the club room',
    askedAt: NOW - 49 * HOUR,
    sealingEnds: NOW - HOUR,
    openingEnds: NOW + 23 * HOUR,
    part: 'opening',
    offerCount: 3,
    openedCount: 2,
    best: { bidder: ADA, price: BigInt(120) * XLM },
  };
  const asked = await onNetwork(() => requestAnswer(), async () => {
    assert.deepEqual(await readCurrent(CONTRACT_ID, ENDPOINTS), { ok: true, request: opening });
    assert.deepEqual(await readRequest(CONTRACT_ID, 2, ENDPOINTS), { ok: true, request: opening });
  });
  assert.deepEqual(asked, [{ name: 'current', args: [] }, { name: 'request', args: [2] }]);

  await onNetwork(() => requestAnswer({ part: scState('Finished') }), async () => {
    assert.deepEqual(await readCurrent(CONTRACT_ID, ENDPOINTS), { ok: true, request: { ...opening, part: 'finished' } });
  });
  await onNetwork(() => sealingAnswer(), async () => {
    const { request } = await readCurrent(CONTRACT_ID, ENDPOINTS);
    assert.deepEqual([request.part, request.offerCount, request.openedCount, request.best], ['sealing', 3, 0, null]);
  });
});

test('no request yet, or a number nobody used, is an ordinary answer', async () => {
  await onNetwork(() => NOTHING, async () => {
    assert.deepEqual(await readCurrent(CONTRACT_ID, ENDPOINTS), { ok: true, request: null });
    assert.deepEqual(await readRequest(CONTRACT_ID, 7, ENDPOINTS), { ok: true, request: null });
  });
  for (const number of [0, -1, 1.5, 4_294_967_296, '2']) {
    assert.deepEqual(await readRequest(CONTRACT_ID, number, ENDPOINTS), INVALID);
    assert.deepEqual(await readOffers(CONTRACT_ID, number, ENDPOINTS), INVALID);
  }
});

test('a request with any wrong part is an unexpected answer', async () => {
  const read = () => readRequest(CONTRACT_ID, 2, ENDPOINTS);
  await refusesEach(read, requestAnswer, {
    number: [u32(1), u32(0), NOTHING],
    title: [text(''), text('x'.repeat(TITLE_MOST_BYTES + 1)), u32(1)],
    asked_at: [u32(NOW), scU64(NOW - HOUR)],
    sealing_ends: [NOTHING, scU64(NOW + 23 * HOUR)],
    opening_ends: [scU64(NOW - HOUR)],
    part: [text('Opening'), scState('Open'), scState('constructor'), u32(1), list([]), list([xdr.ScVal.scvSymbol('Opening'), xdr.ScVal.scvSymbol('Opening')])],
    offer_count: [u32(1), u32(OFFERS_MOST + 1)],
    opened_count: [u32(4), u32(0)],
    best_bidder: [NOTHING, text('a wallet')],
    best_price: [NOTHING, scI128(0), scI128(HIGHEST_PRICE + BigInt(1)), u32(5)],
  });
  // An open offer before the opening time cannot be.
  await refusesEach(read, sealingAnswer, { opened_count: [u32(1)], best_bidder: [scAddress(ADA)], best_price: [scI128(5)] });
  for (const edge of [{ title: text('ş'.repeat(80)) }, { offer_count: u32(OFFERS_MOST) }, { best_price: scI128(HIGHEST_PRICE) }, { best_price: scI128(1) }]) {
    await onNetwork(() => requestAnswer(edge), async () => assert.equal((await read()).ok, true));
  }
});

test('offers come in the order they were sealed, each with its place', async () => {
  const read = () => readOffers(CONTRACT_ID, 2, ENDPOINTS);
  const two = list([offerAnswer(), offerAnswer({ bidder: scAddress(BORA), fingerprint: sealedAs(1), price: scI128(5) })]);
  const asked = await onNetwork(() => two, async () => {
    assert.deepEqual(await read(), {
      ok: true,
      offers: [
        { place: 1, bidder: ADA, fingerprint: FINGERPRINT, price: null },
        { place: 2, bidder: BORA, fingerprint: '01'.repeat(32), price: BigInt(5) },
      ],
    });
  });
  assert.deepEqual(asked, [{ name: 'offers', args: [2] }]);
  await onNetwork(() => list([]), async () => assert.deepEqual(await read(), { ok: true, offers: [] }));

  const many = Array.from({ length: OFFERS_MOST + 1 }, (_, at) => offerAnswer({ bidder: scAddress(testAccount(100 + at).publicKey()) }));
  await onNetwork(() => list(many.slice(1)), async () => assert.equal((await read()).offers.at(-1).place, OFFERS_MOST));
  for (const answer of [list(many), list([offerAnswer(), offerAnswer()]), list([u32(1)]), offerAnswer(), NOTHING]) {
    await onNetwork(() => answer, async () => assert.deepEqual(await read(), UNEXPECTED));
  }
  await refusesEach(read, (changed) => list([offerAnswer(changed)]), {
    bidder: [text('a wallet')],
    fingerprint: [text(FINGERPRINT), xdr.ScVal.scvBytes(Buffer.alloc(31))],
    price: [NOTHING, scI128(-1), scI128(HIGHEST_PRICE + BigInt(1)), u32(0)],
  });
});

test('all a page shows is one reading, and it fails when any part of it does', async () => {
  const answers = { overview: overviewAnswer(), current: requestAnswer(), request: requestAnswer(), offers: list([offerAnswer()]) };
  const asked = await onNetwork(({ name }) => answers[name], async () => {
    const board = await readBoard(CONTRACT_ID, null, ENDPOINTS);
    assert.deepEqual([board.ok, board.overview.owner, board.request.number, board.offers.length], [true, BUYER, 2, 1]);
    assert.deepEqual(await readBoard(CONTRACT_ID, 2, ENDPOINTS), board);
  });
  assert.deepEqual(asked.map(({ name }) => name).sort(), ['current', 'offers', 'offers', 'overview', 'overview', 'request']);
  for (const wrong of ['overview', 'current', 'offers']) {
    await onNetwork(({ name }) => (name === wrong ? text('no') : answers[name]), async () => assert.deepEqual(await readBoard(CONTRACT_ID, null, ENDPOINTS), UNEXPECTED, wrong));
  }
  const first = await onNetwork(({ name }) => (name === 'current' ? NOTHING : answers[name]), async () => {
    const board = await readBoard(CONTRACT_ID, null, ENDPOINTS);
    assert.deepEqual([board.ok, board.request, board.offers], [true, null, []]);
  });
  assert.ok(!first.some(({ name }) => name === 'offers'), 'with no request there are no offers to ask for');
});

test('a reading that fails says why, with the network’s own reason', async () => {
  await onNetwork(() => simulationError('Error(Storage, MissingValue)'), async () => {
    for (const read of [readOverview, readCurrent]) assert.equal((await read(CONTRACT_ID, ENDPOINTS)).ok, false);
  });
  assert.deepEqual(await readOverview('nowhere', ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
});

/* ---- Changes ---- */

/** The connected wallet on the stand-in network of the press tests; `calls` are the trial runs' calls in order. */
async function inBrowser(check) {
  const calls = [];
  const network = standInNetwork(({ name, args }) => {
    calls.push({ name, args: args.map(scValToNative) });
    return NOTHING;
  });
  try {
    browser().openTab();
    await check(network, calls);
  } finally {
    network.restore();
  }
}

const PRICE = BigInt(1_255_000_000);
const CHANGES = [
  ['open_request', (...rest) => openRequest(CONTRACT_ID, ME, 'Paint the club room', 48, 24, ...rest), ['Paint the club room', 48, 24]],
  ['seal', (...rest) => sealOffer(CONTRACT_ID, ME, 2, FINGERPRINT, ...rest), [ME, 2, FINGERPRINT]],
  ['open_offer', (...rest) => openOffer(CONTRACT_ID, ME, 2, PRICE, CODE, ...rest), [ME, 2, PRICE, CODE]],
];

for (const [name, change, args] of CHANGES) {
  test(`${name}: one call with one approval, and a slow network never brings a second`, async () => {
    await inBrowser(async (network, calls) => {
      const stages = [];
      assert.equal((await change((stage) => stages.push(stage))).ok, true);
      assert.deepEqual(calls, [{ name, args }]);
      assert.deepEqual([...new Set(stages)], ['preparing', 'approving', 'sending']);
      assert.equal(network.state.approvals, 1);

      network.state.slow = true;
      const [first, second] = [await change(), await change()];
      assert.deepEqual([first.reason, second.reason, second.hash], ['still-pending', 'another-change', first.hash]);
      network.land();
      assert.equal(times(network.state, name), 2);
      assert.equal(network.state.approvals, 2);
    });
  });

  test(`${name}: a refusal keeps its number`, async () => {
    for (const code of Object.values(TENDER_REFUSALS)) {
      await onNetwork(() => simulationError(`Error(Contract, #${code})`), async () => {
        assert.deepEqual(await change(undefined, ENDPOINTS), { ok: false, reason: 'call-refused', code, hash: null });
      });
    }
  });
}

test('what the contract would refuse by its size is refused before the network is asked', async () => {
  await inBrowser(async ({ state }, calls) => {
    const ask = (title, sealing, opening) => openRequest(CONTRACT_ID, ME, title, sealing, opening);
    const seal = (number, fingerprint) => sealOffer(CONTRACT_ID, ME, number, fingerprint);
    const open = (number, price, code) => openOffer(CONTRACT_ID, ME, number, price, code);
    for (const end of [
      ask('', 1, 1),
      ask('x'.repeat(161), 1, 1),
      ask('ş'.repeat(81), 1, 1),
      ask('x', 0, 1),
      ask('x', 1, 0),
      ask('x', 337, 1),
      ask('x', 1, 337),
      ask('x', 1.5, 1),
      seal(0, FINGERPRINT),
      seal(1, FINGERPRINT.slice(1)),
      seal(1, FINGERPRINT.toUpperCase()),
      seal(1, null),
      open(0, PRICE, CODE),
      open(1, BigInt(0), CODE),
      open(1, HIGHEST_PRICE + BigInt(1), CODE),
      open(1, PRICE, CODE.slice(1)),
      open(1, PRICE, 'A'.repeat(65)),
    ]) {
      assert.deepEqual(await end, { ...INVALID, hash: null });
    }
    assert.deepEqual([calls, state.approvals], [[], 0]);
    // Exactly on the limits, one after the other: a wallet has one change at a time.
    assert.equal((await ask('ş'.repeat(80), 336, 336)).ok, true);
    assert.equal((await open(1, HIGHEST_PRICE, 'A'.repeat(64))).ok, true);
  });
  assert.deepEqual([isTitle('x'), isTitle('x'.repeat(160)), isTitle(''), isTitle('x'.repeat(161))], [true, true, false, false]);
});
