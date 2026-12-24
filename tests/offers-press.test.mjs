/**
 * The working page, pressed as a person presses it, on the stand-in network.
 * Most of it is about the opening line: it is kept before anything is sealed,
 * the price and the code leave the page only at the opening, and a lost or
 * wrong line is told here with nothing sent.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { scValToNative, xdr } from '@stellar/stellar-sdk';

import { ADA, BORA, BUYER, HOUR, NOW, XLM, list, offerAnswer, overviewAnswer, requestAnswer, sealingAnswer, text, times, u32 } from './fixtures/press/answers.mjs';
import { browser, leaveAll, openPage, standInNetwork } from './fixtures/press/page.mjs';
import { connected, goesThroughOnce, words } from './fixtures/press/twice.mjs';
import { CONTRACT_ID, WALLET, captureConsole, scAddress, scI128, scState, scU64 } from './fixtures/stellar/fake-network.mjs';

const { createElement } = await import('react');
const { t } = await import('../lib/i18n/index.js');
const { fingerprintOfOffer } = await import('../lib/sealed-offers/fingerprint.ts');
const { keepLine, openingLine, readOpeningLine } = await import('../lib/sealed-offers/opening-code.ts');
const { TENDER_REFUSALS } = await import('../lib/stellar/tender.ts');
const { refusalWords } = await import('../app/offer-words.ts');
const { TenderArea } = await import('../app/tender-area.tsx');

const ME = WALLET.publicKey();
const ABOUT = { contractId: CONTRACT_ID, number: 2, bidder: ME };
const KEPT = { price: BigInt(1_255_000_000), code: 'K7QF9TRM2XWD4HJNB6VS8PYA' };
const LINE = openingLine(KEPT);
const MY_PRINT = fingerprintOfOffer({ ...ABOUT, ...KEPT });
const OTHERS = [
  { bidder: ADA, fingerprint: 'ab'.repeat(32), price: null },
  { bidder: BORA, fingerprint: 'cd'.repeat(32), price: null },
];
const MINE = { bidder: ME, fingerprint: MY_PRINT, price: null };

const area = () => createElement(TenderArea, { contractId: CONTRACT_ID, locale: 'en' });
const said = (page, key, params) => page.text().replaceAll('\n', '').includes(t(key, 'en', params));
const tick = (page, checked = true) => page.piece('Checkbox').onCheckedChange(checked);

/** A contract with two requests, the second in this `part`. What a change does shows once it has gone through, unless `fixed`. */
function tender({ part = 'sealing', offers = OTHERS, owner = BUYER, count = 2, refuses = null, fixed = false } = {}) {
  const book = { part, offers: [...offers], count, title: 'Paint the club room' };
  let next = null;
  let done = 0;
  return ({ name, args }, state) => {
    if (!fixed && state.landed.length > done) {
      next();
      done = state.landed.length;
    }
    const given = args.map(scValToNative);
    if (name === 'overview') return overviewAnswer({ owner: scAddress(owner), request_count: u32(book.count) });
    if (name === 'request' && given[0] === 1) return requestAnswer({ number: u32(1), title: text('An old one'), part: scState('Finished'), offer_count: u32(0), opened_count: u32(0), best_bidder: xdr.ScVal.scvVoid(), best_price: xdr.ScVal.scvVoid() });
    if (name === 'current' || name === 'request') {
      if (book.count === 0) return xdr.ScVal.scvVoid();
      const shared = { number: u32(book.count), title: text(book.title), offer_count: u32(book.offers.length) };
      if (book.part === 'sealing') return sealingAnswer(shared);
      const opened = book.offers.filter(({ price }) => price !== null).sort((one, other) => (one.price < other.price ? -1 : 1));
      const best = opened.length === 0 ? { best_bidder: xdr.ScVal.scvVoid(), best_price: xdr.ScVal.scvVoid() } : { best_bidder: scAddress(opened[0].bidder), best_price: scI128(opened[0].price) };
      return requestAnswer({ ...shared, ...best, opened_count: u32(opened.length), part: scState(book.part === 'opening' ? 'Opening' : 'Finished') });
    }
    if (name === 'offers') {
      if (given[0] === 1) return list([]);
      return list(book.offers.map(({ bidder, fingerprint, price }) => offerAnswer({ bidder: scAddress(bidder), fingerprint: xdr.ScVal.scvBytes(Buffer.from(fingerprint, 'hex')), price: scI128(price ?? 0) })));
    }
    if (refuses !== null) return { refused: refuses };
    if (name === 'seal') {
      next = () => (book.offers = [...book.offers.filter(({ bidder }) => bidder !== given[0]), { bidder: given[0], fingerprint: given[2], price: null }]);
    } else if (name === 'open_offer') {
      next = () => (book.offers = book.offers.map((offer) => (offer.bidder === given[0] ? { ...offer, price: given[2] } : offer)));
    } else {
      assert.equal(name, 'open_request');
      next = () => Object.assign(book, { count: book.count + 1, part: 'sealing', offers: [], title: given[0] });
    }
    return u32(1);
  };
}

/** A contract of its own for each stand-in network: `goesThroughOnce` makes several of them. */
function tenders(start) {
  const kept = new WeakMap();
  return (call, state) => {
    if (!kept.has(state)) kept.set(state, tender(start));
    return kept.get(state)(call, state);
  };
}

/** The connected page over `answer`. `before` prepares the browser, once its tab is there. */
async function withPage(answer, ready, check, { holds, before = () => {} } = {}) {
  const network = standInNetwork(answer, holds);
  const sent = watched();
  const quiet = captureConsole();
  try {
    const tabs = browser();
    tabs.openTab();
    before();
    const page = await connected(tabs, area, ready);
    await check(page, { network, tabs, sent });
    assert.deepEqual(quiet.seen, [], 'nothing is written to the console');
    page.leave();
  } finally {
    quiet.restore();
    leaveAll();
    sent.restore();
    network.restore();
  }
}

/** Everything that leaves the page: each request's address and body, and each change handed to the wallet. */
function watched() {
  const all = [];
  const [ask, varial] = [globalThis.fetch, globalThis.standInVarial];
  const sign = varial.sign.bind(varial);
  globalThis.fetch = async (input, init = {}) => {
    const body = init.body ?? (typeof input === 'object' && typeof input.clone === 'function' ? await input.clone().text() : '');
    all.push({ to: typeof input === 'string' ? input : (input.url ?? input.href), what: String(body) });
    return ask(input, init);
  };
  varial.sign = (change) => {
    all.push({ to: 'wallet:', what: change });
    return sign(change);
  };
  const others = ['XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name] of others) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: class { constructor() { throw new Error(`the page used ${name}`); } } });
  }
  return {
    all,
    /** The hosts that were asked, with the app's own for an address without one. */
    hosts: () => new Set(all.filter(({ to }) => to !== 'wallet:').map(({ to }) => new URL(to, 'http://localhost:3000').host)),
    /** Where the code or the price of `kept` was, in letters or in the network's own bytes. */
    held(kept) {
      const price = Buffer.alloc(8);
      price.writeBigInt64BE(kept.price);
      const [amount, dashed] = openingLine(kept).split(' · ');
      const letters = [amount, dashed, kept.code, String(kept.price), encodeURIComponent(openingLine(kept))];
      return all.filter(({ to, what }) => {
        if (letters.some((secret) => `${to}\n${what}`.includes(secret))) return true;
        const packed = what.match(/[A-Za-z0-9+/=]{40,}/gu) ?? [];
        return packed.map((one) => Buffer.from(one, 'base64')).some((bytes) => bytes.includes(price) || bytes.includes(kept.code));
      });
    },
    restore() {
      for (const [name, was] of others) was === undefined ? delete globalThis[name] : Object.defineProperty(globalThis, name, was);
    },
  };
}

/** Writes a price and takes the line the page makes for it. */
async function makeLine(page, price = '125.5') {
  page.type(words('offers.makeLine'), price);
  page.press(words('offers.makeLine'));
  await page.settle();
  return readOpeningLine(page.text().replaceAll('\n', '').match(/[0-9.]+ · (?:[0-9A-Z]{4}-){5}[0-9A-Z]{4}/u)[0]);
}

const callsOf = (network) => network.state.changes.map((change) => change.operations[0].func.invokeContract()).map((call) => [call.functionName().toString(), ...call.args().map(scValToNative)]);

goesThroughOnce({
  what: 'sealing an offer',
  call: 'seal',
  answer: tenders(),
  holds: (state) => 10_000 - times(state, 'seal'),
  left: '9,999 test XLM',
  element: area,
  ready: 'offers.readAgain',
  start: async (page) => {
    // Once one is sealed, the next one replaces it: the same one twice would be refused.
    if (page.button(words('offers.replaceTitle')) !== undefined && !page.press(words('offers.replaceTitle'))) return false;
    if (page.button(words('offers.makeLine')) !== undefined) {
      if (page.button(words('offers.makeLine')).disabled) return false;
      await makeLine(page);
    }
    tick(page);
    return page.press(words('offers.seal'));
  },
});

goesThroughOnce({
  what: 'opening an offer',
  call: 'open_offer',
  answer: tender({ fixed: true, part: 'opening', offers: [...OTHERS, MINE] }),
  holds: (state) => 10_000 - times(state, 'open_offer'),
  left: '9,999 test XLM',
  element: area,
  ready: 'offers.open',
  start: (page) => {
    if (page.button(words('offers.open')).disabled) return false;
    page.type(words('offers.open'), LINE);
    return page.press(words('offers.open'));
  },
});

goesThroughOnce({
  what: 'opening a request',
  call: 'open_request',
  answer: tender({ fixed: true, part: 'finished', owner: ME }),
  holds: (state) => 10_000 - times(state, 'open_request'),
  left: '9,999 test XLM',
  element: area,
  ready: 'offers.openRequest',
  start: (page) => {
    if (page.button(words('offers.openRequest')).disabled) return false;
    page.type(words('offers.openRequest'), 'Fix the roof', '2', '3');
    return page.press(words('offers.openRequest'));
  },
});

test('sealing: the line is kept first, the button waits for the person’s own copy, and only the fingerprint leaves the page', async () => {
  await withPage(tender(), 'offers.makeLine', async (page, { network, tabs, sent }) => {
    // A form sent before the page has woken up would put every named field into the address bar.
    assert.deepEqual(page.pieces('Input').map(({ name }) => name), [undefined]);
    // The browser keeps the price from the next press on, so who can find it there is said before that press.
    assert.ok(said(page, 'offers.browserWillKeep') && tabs.kept.size === 0);
    const kept = await makeLine(page);
    assert.equal(kept.price, BigInt(1_255_000_000));
    assert.ok(said(page, 'offers.keepWhy') && said(page, 'offers.browserKeeps'));
    assert.ok([...tabs.kept.values()].includes(openingLine(kept)), 'this browser keeps it before anything is signed');
    assert.equal(network.state.approvals, 0);
    assert.equal(page.press(words('offers.seal')), false, 'without a copy the button rests');
    tick(page);
    assert.equal(page.press(words('offers.seal')), true);
    await page.until(() => said(page, 'offers.sealed'), 'the offer is sealed');
    assert.deepEqual(callsOf(network), [['seal', ME, 2, fingerprintOfOffer({ ...ABOUT, ...kept })]]);

    assert.ok(said(page, 'offers.mineSealed', { place: '3' }) && said(page, 'offers.browserHasIt'));
    assert.ok(!page.text().includes(kept.code.slice(0, 4)), 'the line is not left open on the page');
    page.press(words('offers.showLine'));
    assert.ok(page.text().replaceAll('\n', '').includes(openingLine(kept)));

    assert.ok(sent.all.length > 5 && sent.all.some(({ to }) => to === 'wallet:'));
    assert.deepEqual(sent.held(kept), [], 'the price and the code are in nothing that left the page');
    assert.ok(!sent.hosts().has('localhost:3000'), 'the app’s own addresses were asked nothing');
    assert.ok([...sent.hosts()].every((host) => host.endsWith('.stellar.org')), [...sent.hosts()].join(' '));
    assert.equal(globalThis.window.location.href, 'http://localhost:3000/', 'and the address bar holds nothing');
  });
});

test('opening: the kept line opens the offer with one press, and the price is sent only then', async () => {
  const before = () => assert.equal(keepLine(ABOUT, KEPT), true);
  await withPage(tender({ part: 'opening', offers: [{ ...OTHERS[0], price: BigInt(140) * XLM }, OTHERS[1], MINE] }), 'offers.open', async (page, { network, sent }) => {
    assert.ok(said(page, 'offers.openKept', { price: '125.5 test XLM' }) && said(page, 'offers.bestSoFar', { price: '140 test XLM', wallet: `${ADA.slice(0, 4)}…${ADA.slice(-4)}` }));
    assert.deepEqual(sent.held(KEPT), [], 'a page that only waits sends neither');
    page.press(words('offers.open'));
    await page.until(() => said(page, 'offers.opened', { price: '125.5 test XLM' }), 'the offer is open');
    assert.deepEqual(callsOf(network), [['open_offer', ME, 2, KEPT.price, KEPT.code]]);
    assert.ok(sent.held(KEPT).length > 0, 'the same watch sees them once they are sent');
    assert.ok(said(page, 'offers.bestSoFarYours', { price: '125.5 test XLM' }));
    assert.equal(page.button(words('offers.open')), undefined, 'an open offer has no button to open it');
  }, { before });
});

test('opening without a kept line: a line that is not whole or opens something else is told here, and nothing is sent', async () => {
  await withPage(tender({ part: 'opening', offers: [...OTHERS, MINE] }), 'offers.open', async (page, { network, sent }) => {
    assert.ok(said(page, 'offers.openPaste') && said(page, 'offers.openLost'));
    for (const [line, key] of [['', 'offers.lineNotWhole'], ['125.5', 'offers.lineNotWhole'], [LINE.replace('125.5', '99'), 'offers.lineOther'], [LINE.replace('K7QF', 'K7QG'), 'offers.lineOther']]) {
      page.type(words('offers.open'), line);
      page.press(words('offers.open'));
      await page.settle();
      assert.ok(said(page, key, { example: LINE }), line);
    }
    assert.deepEqual([network.state.approvals, sent.held(KEPT).length], [0, 0]);
    page.type(words('offers.open'), LINE.toLowerCase());
    page.press(words('offers.open'));
    await page.until(() => said(page, 'offers.opened', { price: '125.5 test XLM' }), 'the right line opens it');
  });
});

test('a lost line is told while another offer can still be sealed, and a copy is tried here', async () => {
  await withPage(tender({ offers: [MINE, ...OTHERS] }), 'offers.replaceTitle', async (page, { network, sent }) => {
    assert.ok(page.text().includes('This browser has no line that opens your offer.'));
    assert.equal(page.button(words('offers.showLine')), undefined);
    for (const [line, key] of [['K7QF', 'offers.lineNotWhole'], [LINE.replace('125.5', '125.6'), 'offers.lineOther'], [LINE, 'offers.checkFits']]) {
      page.type(words('offers.checkAction'), line);
      page.press(words('offers.checkAction'));
      assert.ok(said(page, key, { example: LINE }), line);
    }
    const asked = sent.all.length;
    page.press(words('offers.replaceTitle'));
    assert.ok(said(page, 'offers.replaceNote'));
    const kept = await makeLine(page, '99');
    assert.equal(sent.all.length, asked, 'trying a copy and making a line ask nothing');
    tick(page);
    page.press(words('offers.seal'));
    await page.until(() => said(page, 'offers.mineSealed', { place: '3' }), 'the new offer stands last');
    assert.deepEqual(callsOf(network), [['seal', ME, 2, fingerprintOfOffer({ ...ABOUT, ...kept })]]);
    assert.ok(said(page, 'offers.browserHasIt') && said(page, 'offers.sealed'), 'the form is gone and the new line is the one that counts');
  });
});

test('of several kept lines the page takes the one that opens the sealed offer, and none when none does', async () => {
  const newer = { price: BigInt(5) * XLM, code: '0123456789ABCDEFGHJKMNPQ' };
  const both = () => [KEPT, newer].forEach((kept) => keepLine(ABOUT, kept));
  await withPage(tender({ offers: [...OTHERS, MINE] }), 'offers.showLine', async (page) => {
    page.press(words('offers.showLine'));
    const shown = page.text().replaceAll('\n', '');
    assert.ok(shown.includes(LINE) && !shown.includes(openingLine(newer)), 'the second seal never arrived: the first line still counts');
  }, { before: both });
  await withPage(tender({ offers: [...OTHERS, MINE] }), 'offers.replaceTitle', async (page) => {
    assert.ok(page.text().includes('This browser has no line that opens your offer.'));
  }, { before: () => keepLine(ABOUT, newer) });
});

test('another price brings another code and an empty box; a wrong price brings no line', async () => {
  await withPage(tender(), 'offers.makeLine', async (page, { tabs }) => {
    for (const [price, sentence] of [['', words('wallet.amountEmpty')], ['0', words('error.stellarAmountNotPositive')], ['1000000000.0000001', words('offers.refusedPrice')], ['1,000', words('wallet.amountFormat')]]) {
      page.type(words('offers.makeLine'), price);
      page.press(words('offers.makeLine'));
      await page.settle();
      assert.ok(page.text().includes(sentence) && page.button(words('offers.seal')) === undefined, price);
    }
    assert.equal(tabs.kept.size, 0);
    const first = await makeLine(page);
    tick(page);
    assert.equal(page.button(words('offers.seal')).disabled, false);
    page.press(words('offers.changePrice'));
    const second = await makeLine(page);
    assert.notEqual(second.code, first.code);
    assert.equal(page.piece('Checkbox').checked, false);
    assert.equal(page.button(words('offers.seal')).disabled, true);
  });
});

test('a browser that keeps nothing says so before the seal, and the open page still holds the line after it', async () => {
  const before = () => {
    globalThis.window.localStorage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  };
  await withPage(tender(), 'offers.makeLine', async (page, { network }) => {
    const kept = await makeLine(page);
    assert.ok(said(page, 'offers.browserKeepsNot') && !said(page, 'offers.browserKeeps'));
    tick(page);
    page.press(words('offers.seal'));
    await page.until(() => said(page, 'offers.pageHasIt'), 'the page says how long it holds the line');
    page.press(words('offers.showLine'));
    assert.ok(page.text().replaceAll('\n', '').includes(openingLine(kept)));
    assert.equal(network.state.landed.length, 1);
  }, { before });
});

test('while a change may still go through, the page’s other presses rest', async () => {
  await withPage(tender({ offers: [...OTHERS, MINE] }), 'offers.replaceTitle', async (page, { network }) => {
    network.state.slow = true;
    page.press(words('offers.replaceTitle'));
    await makeLine(page, '99');
    tick(page);
    page.press(words('offers.seal'));
    await page.until(() => said(page, 'error.stellarStillPending'), 'it may still go through');
    assert.ok(page.piece('Checkbox').disabled && page.button(words('offers.seal')).disabled && page.button(words('offers.changePrice')).disabled);
    network.land();
    page.lineButton().onClick();
    await page.until(() => said(page, 'offers.mineSealed', { place: '3' }), 'once it is through, the page shows the new offer');
    assert.equal(page.button(words('offers.seal')), undefined);
  });
});

test('the buyer opens the next request once none runs, sees its ends first, and makes no offer', async () => {
  await withPage(tender({ part: 'finished', owner: ME }), 'offers.openRequest', async (page, { network }) => {
    assert.equal(page.button(words('offers.makeLine')), undefined);
    for (const [title, sealing, opening, key] of [['  ', '2', '3', 'offers.titleWrong'], ['ş'.repeat(81), '2', '3', 'offers.titleWrong'], ['Roof', '0', '3', 'offers.hoursWrong'], ['Roof', '2', '337', 'offers.hoursWrong'], ['Roof', '1.5', '3', 'offers.hoursWrong']]) {
      page.type(words('offers.openRequest'), title, sealing, opening);
      page.press(words('offers.openRequest'));
      await page.settle();
      assert.ok(said(page, key), `${title} ${sealing} ${opening}`);
    }
    assert.equal(network.state.approvals, 0);
    page.type(words('offers.openRequest'), ' Fix the roof ', '2', '336');
    const { momentWords } = await import('../app/offer-words.ts');
    assert.ok(said(page, 'offers.requestPlan', { sealing: momentWords(NOW + 2 * HOUR, 'en'), opening: momentWords(NOW + 338 * HOUR, 'en') }));
    page.press(words('offers.openRequest'));
    await page.until(() => said(page, 'offers.requestOpened'), 'the request is open');
    assert.deepEqual(callsOf(network), [['open_request', 'Fix the roof', 2, 336]]);
    assert.ok(page.text().includes('Fix the roof') && said(page, 'offers.buyerWaits', { moment: momentWords(NOW + 71 * HOUR, 'en') }));
    assert.equal(page.button(words('offers.openRequest')), undefined, 'a running request has no such button');
  });
});

test('the ends shown to the buyer move on while the form stays open', async (context) => {
  await withPage(tender({ part: 'finished', owner: ME }), 'offers.openRequest', async (page) => {
    const { momentWords } = await import('../app/offer-words.ts');
    const later = Date.now() + 5 * HOUR * 1000;
    context.mock.method(Date, 'now', () => later);
    page.type(words('offers.openRequest'), 'Fix the roof', '2', '3');
    assert.ok(said(page, 'offers.requestPlan', { sealing: momentWords(NOW + 7 * HOUR, 'en'), opening: momentWords(NOW + 10 * HOUR, 'en') }), page.text());
  });
});

test('a bidder reads the right moments: when to come back, and by when the offer must be open', async () => {
  const { momentWords } = await import('../app/offer-words.ts');
  const at = (hours) => ({ moment: momentWords(NOW + hours * HOUR, 'en') });
  const lines = (page) => page.text().replaceAll('\n', '');
  const ends = (one, other) => `${t('offers.partSealing', 'en')}${t('offers.until', 'en', one)}${t('offers.partOpening', 'en')}${t('offers.until', 'en', other)}`;
  await withPage(tender({ offers: [...OTHERS, MINE] }), 'offers.showLine', async (page) => {
    assert.ok(lines(page).includes(ends(at(47), at(71))) && said(page, 'offers.comeBack', at(47)), page.text());
  }, { before: () => keepLine(ABOUT, KEPT) });
  await withPage(tender({ offers: [...OTHERS, MINE] }), 'offers.replaceTitle', async (page) => {
    assert.ok(said(page, 'offers.browserLost', at(47)), page.text());
  });
  await withPage(tender({ part: 'opening', offers: [...OTHERS, MINE] }), 'offers.open', async (page) => {
    assert.ok(lines(page).includes(ends(at(-1), at(23))) && said(page, 'offers.openShows', at(23)), page.text());
  });
});

/** What a wallet with nothing to press reads. */
async function reads(answer, keys, { ready = 'offers.earlier', holds } = {}) {
  await withPage(answer, ready, (page, { network }) => {
    for (const key of keys) assert.ok(said(page, key), `${key}\n${page.text()}`);
    for (const key of ['offers.makeLine', 'offers.seal', 'offers.open', 'offers.openRequest', 'offers.replaceTitle']) {
      assert.ok(page.button(words(key))?.disabled !== false, `${key} would only be refused`);
    }
    assert.equal(network.state.sent, 0);
  }, { holds });
}

test('no button is there where every press would be refused', async () => {
  const full = Array.from({ length: 25 }, (_, at) => ({ bidder: `${at}`, fingerprint: 'ab'.repeat(32), price: null }));
  const { testAccount } = await import('./fixtures/stellar/fake-network.mjs');
  await reads(tender({ offers: full.map((offer, at) => ({ ...offer, bidder: testAccount(60 + at).publicKey() })) }), ['offers.placesFull']);
  await reads(tender({ owner: ME }), ['offers.buyerIntro']);
  await reads(tender({ owner: ME, part: 'opening' }), ['offers.buyerIntro']);
  await reads(tender({ part: 'opening' }), ['offers.mineNone']);
  await reads(tender({ part: 'finished', offers: [...OTHERS, MINE] }), ['offers.mineNever', 'offers.finishedClosed', 'offers.envelopeNever']);
  await reads(tender({ part: 'finished', offers: [] }), ['offers.mineNone', 'offers.finishedNone']);
  await reads(tender(), ['offers.moneyFirst'], { holds: () => 0 });
  await reads(tender({ count: 0 }), ['offers.noRequest', 'offers.exampleBadge'], { ready: 'offers.exampleSeal' });
});

test('an older request is read by its number, and the way back leads to the newest', async () => {
  await withPage(tender(), 'offers.earlier', async (page) => {
    page.press(words('offers.earlier'));
    await page.until(() => page.text().includes('An old one'), 'the first request is shown');
    assert.ok(said(page, 'offers.finishedNone'));
    assert.equal(page.button(words('offers.earlier')), undefined, 'there is nothing before the first');
    page.press(words('offers.later'));
    await page.until(() => page.text().includes('Paint the club room'), 'the newest is shown again');
    assert.equal(page.button(words('offers.later')), undefined);
  });
});

test('back from an older request the page follows the newest one, also when another is opened', async () => {
  await withPage(tender({ part: 'finished', owner: ME }), 'offers.openRequest', async (page) => {
    page.press(words('offers.earlier'));
    await page.until(() => page.text().includes('An old one'), 'the first request is shown');
    assert.equal(page.button(words('offers.openRequest')), undefined, 'a new request is opened from the newest one only');
    page.press(words('offers.later'));
    await page.until(() => page.button(words('offers.openRequest')) !== undefined, 'the newest is shown again');
    page.type(words('offers.openRequest'), 'Fix the roof', '2', '3');
    page.press(words('offers.openRequest'));
    await page.until(() => said(page, 'offers.requestOpened'), 'the request is open');
    assert.ok(page.text().includes('Fix the roof') && page.button(words('offers.later')) === undefined, 'the page shows the new one');
  });
});

test('without a wallet everything can be read, and nothing asks for a price', async () => {
  const network = standInNetwork(tender());
  try {
    browser().openTab();
    const page = openPage(area());
    await page.until(() => said(page, 'offers.countMany', { count: '2' }), 'the request is read');
    await page.settle();
    assert.ok(page.button(words('wallet.connect')) !== undefined && page.piece('Input') === undefined);
    page.leave();
  } finally {
    leaveAll();
    network.restore();
  }
});

test('a cleared test network leaves the example, and a network that does not answer can be asked again', async () => {
  const network = standInNetwork(tender());
  const reachable = globalThis.fetch;
  try {
    browser().openTab();
    globalThis.fetch = async () => {
      throw new TypeError('no network');
    };
    const page = openPage(area());
    await page.until(() => said(page, 'error.stellarUnreachable'), 'the page says so');
    globalThis.fetch = reachable;
    page.press(words('wallet.tryAgain'));
    await page.until(() => said(page, 'offers.countMany', { count: '2' }), 'and reads it on a press');
    page.leave();
  } finally {
    leaveAll();
    network.restore();
  }
  const cleared = standInNetwork(() => ({ missing: true }));
  const { simulationError } = await import('./fixtures/stellar/fake-network.mjs');
  globalThis.fetch = async (input, init = {}) => {
    const asked = JSON.parse(String(init.body ?? (await input.text())));
    return Response.json({ jsonrpc: '2.0', id: asked.id, result: simulationError('HostError: Error(Storage, MissingValue) contract instance') });
  };
  try {
    browser().openTab();
    const page = openPage(area());
    await page.until(() => said(page, 'offers.gone'), 'the page says that it is gone');
    assert.ok(page.button(words('offers.exampleSeal')) !== undefined);
    page.leave();
  } finally {
    leaveAll();
    cleared.restore();
  }
});

test('each refusal of the contract has its own words in both languages', async () => {
  for (const locale of ['en', 'tr']) {
    const all = Object.values(TENDER_REFUSALS).map((code) => refusalWords({ ok: false, reason: 'call-refused', code, hash: null }, locale));
    assert.ok(all.every((sentence) => typeof sentence === 'string' && !sentence.startsWith('offers.')), locale);
    assert.equal(new Set(all).size, 16, locale);
    assert.equal(refusalWords({ ok: false, reason: 'declined', hash: null }, locale), undefined);
    assert.equal(refusalWords({ ok: false, reason: 'rejected', hash: null }, locale), t('offers.rejected', locale));
  }
  await withPage(tender({ refuses: 905 }), 'offers.makeLine', async (page) => {
    await makeLine(page);
    tick(page);
    page.press(words('offers.seal'));
    await page.until(() => said(page, 'offers.refusedSealingOver'), 'the contract’s refusal is told');
    assert.ok(page.button(words('offers.seal')) !== undefined, 'and the line is still there');
  });
});
