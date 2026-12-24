/**
 * What is drawn before anybody presses anything, the worked example played from
 * the first price to the refusal, and the words: in English and in Turkish, with
 * nothing asked of any network.
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CONTRACT_ID, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';
import { browser, leaveAll, openPage } from './fixtures/press/page.mjs';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { t } = await import('../lib/i18n/index.js');
const { inFours } = await import('../lib/fingerprint/sha256.ts');
const { EXAMPLE_FINGERPRINT, EXAMPLE_OFFER, EXAMPLE_OTHERS } = await import('../lib/sealed-offers/example.ts');
const { fingerprintOfOffer } = await import('../lib/sealed-offers/fingerprint.ts');
const { Envelopes } = await import('../app/envelopes.tsx');
const { ExampleDesk, lowestOf } = await import('../app/example-desk.tsx');
const { OFFERS_MOST } = await import('../lib/stellar/tender.ts');
const { statusWords } = await import('../app/offer-words.ts');
const { default: Page } = await import('../app/page.tsx');

const root = fileURLToPath(new URL('../', import.meta.url));
const wordsOf = (locale) => JSON.parse(readFileSync(`${root}lib/i18n/locales/${locale}.json`, 'utf8'));
const plain = (html) => html.replaceAll(/<!--.*?-->/gu, '').replaceAll('&#x27;', "'");

/** Draws as the server does, and holds that nothing was asked or written to the console meanwhile. */
function drawn(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return plain(renderToString(element));
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual([network.requests, quiet.seen], [[], []]);
  }
}

test('the first page is the example with no record, and the request once Tellop has written one', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'sealed-offers-'));
  const here = process.cwd();
  try {
    process.chdir(folder);
    const before = drawn(await Page());
    for (const key of ['app.title', 'stellar.testNetwork', 'offers.exampleBadge', 'offers.exampleHere', 'guide.title', 'offers.guideOwner', 'offers.knowWallets', 'offers.knowClosed', 'offers.knowBuyer']) {
      assert.ok(before.includes(t(key, 'en')), key);
    }
    assert.ok(before.includes('data-tellop-app-marker="ok"') && !before.includes(t('offers.reading', 'en')));
    mkdirSync('stellar/contracts', { recursive: true });
    writeFileSync('stellar/contracts/tender.json', JSON.stringify({ contractId: CONTRACT_ID, publishedAt: '2026-12-01T09:00:00Z', wasmSha256: EXAMPLE_FINGERPRINT, checked: false }));
    const after = drawn(await Page());
    assert.ok(after.includes(t('offers.reading', 'en')) && !after.includes(t('offers.exampleBadge', 'en')) && !after.includes(t('guide.title', 'en')));
    assert.ok(after.includes(t('offers.knowWallets', 'en')));
  } finally {
    process.chdir(here);
    rmSync(folder, { recursive: true, force: true });
  }
});

for (const locale of ['en', 'tr']) {
  test(`the example in ${locale}: a price is sealed, only its fingerprint shows, it opens, and another price is refused`, () => {
    const network = installFakeNetwork();
    const quiet = captureConsole();
    const tabs = browser();
    tabs.openTab();
    try {
      const page = openPage(createElement(ExampleDesk, { locale }));
      const say = (key, params) => t(key, locale, params);
      const line = () => page.text().replaceAll('\n', '');
      const shows = (fingerprint) => line().includes(inFours(fingerprint).map((four) => `${four} `).join(''));
      const amount = locale === 'en' ? '125.5' : '125,5';
      assert.equal(page.fields(say('offers.exampleSeal'))[0].value, amount);
      assert.ok(!shows(EXAMPLE_FINGERPRINT));

      page.type(say('offers.exampleSeal'), '-3');
      page.press(say('offers.exampleSeal'));
      assert.ok(line().includes(say('error.stellarAmountNotPositive')) && page.button(say('offers.exampleOpen')) === undefined);
      page.type(say('offers.exampleSeal'), amount);
      page.press(say('offers.exampleSeal'));
      assert.ok(shows(EXAMPLE_FINGERPRINT), 'the fingerprint that the contract’s own test holds');
      assert.ok(!line().includes(amount) && !line().includes('K7QF'), 'neither the price nor the code is on the sealed page');
      assert.ok(line().includes(say('offers.countMany', { count: '3' })));

      page.press(say('offers.exampleOpen'));
      assert.ok(line().includes(say('offers.bestSoFar', { price: '118 test XLM', wallet: say('offers.exampleBora') })) && line().includes('140') && line().includes(amount));
      page.press(say('offers.exampleTry'));
      const refused = fingerprintOfOffer({ ...EXAMPLE_OFFER, price: BigInt(1_100_000_000) });
      assert.ok(line().includes(say('offers.exampleRefused', { price: '110 test XLM' })) && shows(EXAMPLE_FINGERPRINT) && shows(refused));
      page.type(say('offers.exampleTry'), amount);
      assert.ok(!line().includes(say('offers.exampleRefused', { price: '110 test XLM' })), 'a new price takes the old answer away');
      page.press(say('offers.exampleTry'));
      assert.ok(line().includes(say('offers.exampleSame')), 'the sealed price itself opens');

      page.press(say('offers.exampleAgain'));
      page.type(say('offers.exampleSeal'), '99');
      page.press(say('offers.exampleSeal'));
      assert.ok(!shows(fingerprintOfOffer({ ...EXAMPLE_OFFER, price: BigInt(990_000_000) })), 'starting again takes a new code');
      page.press(say('offers.exampleOpen'));
      assert.ok(line().includes(say('offers.bestSoFarYours', { price: '99 test XLM' })));
      page.leave();
    } finally {
      leaveAll();
      quiet.restore();
      network.restore();
      delete globalThis.window;
    }
    assert.deepEqual([network.requests, quiet.seen, tabs.kept.size], [[], [], 0], 'nothing asked, written or kept');
  });
}

test('the lowest price wins, and of two equal ones the envelope sealed first', () => {
  const offers = [140, 118, 118, null].map((price, at) => ({ place: at + 1, bidder: `W${at + 1}`, fingerprint: '', price: price === null ? null : BigInt(price) }));
  assert.deepEqual(lowestOf(offers), { bidder: 'W2', price: BigInt(118) });
  assert.equal(lowestOf(offers.slice(3)), null);
});

test('an envelope shows a price only once it is open, and says how it ended', () => {
  const [{ bidder: one }, { bidder: two }] = EXAMPLE_OTHERS;
  const offers = [
    { place: 1, bidder: one, fingerprint: 'ab'.repeat(32), price: BigInt(1_400_000_000) },
    { place: 2, bidder: two, fingerprint: 'cd'.repeat(32), price: null },
  ];
  const row = (part) => drawn(createElement(Envelopes, { offers, part, best: { bidder: one, price: offers[0].price }, who: (wallet) => wallet.slice(0, 4), mine: null, free: null, locale: 'en' }));
  const opening = row('opening');
  assert.ok(opening.includes('>140</p>') && opening.includes(t('offers.envelopeBestSoFar', 'en')) && opening.includes(t('offers.envelopeSealed', 'en')) && opening.includes('cdcd…cdcd'));
  const finished = row('finished');
  assert.ok(finished.includes(t('offers.envelopeBest', 'en')) && finished.includes(t('offers.envelopeNever', 'en')) && !finished.includes(`>${t('offers.envelopeSealed', 'en')}<`));
});

test('of two equal prices one envelope is marked, the one the contract names', () => {
  const offers = EXAMPLE_OTHERS.map(({ bidder }, at) => ({ place: at + 1, bidder, fingerprint: 'ab'.repeat(32), price: BigInt(1_180_000_000) }));
  const row = drawn(createElement(Envelopes, { offers, part: 'finished', best: { bidder: offers[0].bidder, price: offers[0].price }, who: (wallet) => wallet, mine: null, free: null, locale: 'en' }));
  assert.equal(row.split('data-lowest').length - 1, 1);
  assert.ok(row.indexOf(t('offers.envelopeBest', 'en')) < row.indexOf(offers[1].bidder), 'the first of the two');
});

test('how a request stands is said for each part and count', () => {
  const said = (part, offerCount, openedCount = 0, best = null, mine = null) => statusWords({ part, offerCount, openedCount, best }, (wallet) => wallet, mine, 'en');
  const best = { bidder: 'W1', price: BigInt(10_000_000) };
  assert.deepEqual(said('sealing', 0), [t('offers.countNone', 'en')]);
  assert.deepEqual(said('sealing', 1), [t('offers.countOne', 'en')]);
  assert.deepEqual(said('opening', 0), [t('offers.finishedNone', 'en')]);
  assert.deepEqual(said('opening', 4), ['0 of 4 envelopes are open.']);
  assert.deepEqual(said('opening', 4, 1, best), ['Lowest so far: 1 test XLM, from W1.', '1 of 4 envelopes are open.']);
  assert.deepEqual(said('finished', 4), [t('offers.finishedClosed', 'en')]);
  assert.deepEqual(said('finished', 4, 1, best, 'W1'), ['Lowest price: 1 test XLM. It is your offer.']);
});

test('every word is in English and Turkish, each one is used, and none promises more than the app does', () => {
  const [en, tr] = [wordsOf('en'), wordsOf('tr')];
  const own = Object.keys(en).filter((key) => key.startsWith('offers.'));
  assert.deepEqual(Object.keys(tr).filter((key) => key.startsWith('offers.')), own);
  const code = readdirSync(`${root}app`).filter((name) => /\.tsx?$/u.test(name)).map((name) => readFileSync(`${root}app/${name}`, 'utf8')).join('\n');
  assert.deepEqual(own.filter((key) => !code.includes(`'${key}'`)), [], 'a word nobody reads');
  const slots = (sentence) => [...sentence.matchAll(/\{(\w+)\}/gu)].map(([, name]) => name).sort();
  for (const key of own) {
    assert.deepEqual(slots(tr[key]), slots(en[key]), key);
    assert.doesNotMatch(`${en[key]} ${tr[key]}`, /\b(hash|commit|transaction|table|column|index|branch|schema|safe|secure|audited|reviewed|company|companies)\b|güvenli|şirket/iu, key);
  }
});

test('the limits are said with the contract’s own number of places, and a Turkish number never runs into the next sentence', () => {
  const [en, tr] = [wordsOf('en'), wordsOf('tr')];
  for (const key of ['offers.knowWallets', 'offers.placesFull', 'offers.refusedFull']) {
    for (const locale of [en, tr]) assert.ok(locale[key].includes(String(OFFERS_MOST)), key);
  }
  // In Turkish "3. Fiyatlar" is read as "third prices": a number is never the last word before a full stop.
  for (const [key, sentence] of Object.entries(tr)) if (key.startsWith('offers.')) assert.doesNotMatch(sentence, /\{(?:place|count|number|opened)\}\. \p{Lu}/u, key);
});
