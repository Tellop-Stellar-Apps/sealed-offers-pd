/** The page's numbers, times and refusals in words. */

import { formatDate, formatDecimal, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { ChangeEnd } from '../lib/stellar/change.ts';
import { formatTestMoney } from '../lib/stellar/network.ts';
import type { TenderRequest } from '../lib/stellar/tender.ts';

/** "125.5 test XLM", with the reader's own decimal mark. */
export function moneyWords(stroops: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: amountWords(stroops, locale) });
}

export function amountWords(stroops: bigint, locale: Locale): string {
  return formatDecimal(formatTestMoney(stroops), locale);
}

/** A moment of the network's clock, in seconds, as the day and time on this computer. */
export function momentWords(seconds: number, locale: Locale): string {
  const moment = new Date(seconds * 1000);
  return t('offers.moment', locale, { date: formatDate(moment, locale), time: formatTime(moment, locale) });
}

/** How a request stands, in a line or two. `who` names a wallet, and `mine` is the person's own. */
export function statusWords(
  request: Pick<TenderRequest, 'part' | 'offerCount' | 'openedCount' | 'best'>,
  who: (wallet: string) => string,
  mine: string | null,
  locale: Locale,
): readonly string[] {
  const { part, offerCount: count, openedCount: opened, best } = request;
  if (part === 'sealing') {
    if (count === 0) return [t('offers.countNone', locale)];
    return [count === 1 ? t('offers.countOne', locale) : t('offers.countMany', locale, { count: String(count) })];
  }
  if (count === 0) return [t('offers.finishedNone', locale)];
  const lowest = best === null ? null : { price: moneyWords(best.price, locale), wallet: who(best.bidder) };
  const yours = best !== null && best.bidder === mine;
  if (part === 'finished') {
    if (lowest === null) return [t('offers.finishedClosed', locale)];
    return [yours ? t('offers.bestFinalYours', locale, lowest) : t('offers.bestFinal', locale, lowest)];
  }
  const howMany = t('offers.openedCount', locale, { opened: String(opened), count: String(count) });
  if (lowest === null) return [howMany];
  return [yours ? t('offers.bestSoFarYours', locale, lowest) : t('offers.bestSoFar', locale, lowest), howMany];
}

/** The message key for each of the contract's refusal numbers (`TENDER_REFUSALS`). */
const REFUSAL_KEYS: Readonly<Record<number, string>> = Object.freeze({
  900: 'offers.refusedTitle',
  901: 'offers.refusedHours',
  902: 'offers.refusedRunning',
  903: 'offers.refusedNumber',
  904: 'offers.refusedOwner',
  905: 'offers.refusedSealingOver',
  906: 'offers.refusedFingerprint',
  907: 'offers.refusedSame',
  908: 'offers.refusedFull',
  909: 'offers.refusedEarly',
  910: 'offers.refusedLate',
  911: 'offers.refusedNone',
  912: 'offers.refusedOpen',
  913: 'offers.refusedPrice',
  914: 'offers.refusedCode',
  915: 'offers.refusedOther',
});

/** The app's own words for a change that did not go through, or `undefined` where the kit's words for the reason say enough. */
export function refusalWords(end: Extract<ChangeEnd, { readonly ok: false }>, locale: Locale): string | undefined {
  if (end.reason === 'rejected') return t('offers.rejected', locale);
  if (end.reason !== 'call-refused' || end.code === undefined || !Object.hasOwn(REFUSAL_KEYS, end.code)) return undefined;
  return t(REFUSAL_KEYS[end.code], locale);
}
