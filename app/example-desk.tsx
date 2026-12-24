'use client';

/**
 * The worked example: seal a price, see that others get only its fingerprint,
 * open it, then try to open it with another price. It uses the same fingerprint
 * and the same comparison as a real offer. No wallet, no network, nothing kept.
 */

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { inFours } from '../lib/fingerprint/sha256.ts';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { EXAMPLE_OFFER, EXAMPLE_OTHERS } from '../lib/sealed-offers/example.ts';
import { fingerprintOfOffer } from '../lib/sealed-offers/fingerprint.ts';
import type { HiddenOffer } from '../lib/sealed-offers/fingerprint.ts';
import { newOpeningCode, openingLine } from '../lib/sealed-offers/opening-code.ts';
import { isPrice } from '../lib/stellar/tender.ts';
import type { BestOffer, TenderOffer } from '../lib/stellar/tender.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { Envelopes } from './envelopes.tsx';
import { NoticeLine } from './notice-line.tsx';
import { amountWords, moneyWords, statusWords } from './offer-words.ts';
import { RequestHead } from './request-head.tsx';

/** The price already written in the second field: lower than both others. */
const BETTER_PRICE = BigInt(1_100_000_000);

/** The offers as the contract would give them: closed ones have no price. */
function asSealed(hidden: readonly HiddenOffer[], opened: boolean): readonly TenderOffer[] {
  return hidden.map((offer, at) => ({ place: at + 1, bidder: offer.bidder, fingerprint: fingerprintOfOffer(offer) ?? '', price: opened ? offer.price : null }));
}

/** The lowest opened price; of two equal ones, the one sealed first. */
export function lowestOf(offers: readonly TenderOffer[]): BestOffer | null {
  let best: BestOffer | null = null;
  for (const { bidder, price } of offers) if (price !== null && (best === null || price < best.price)) best = { bidder, price };
  return best;
}

export function ExampleDesk({ locale }: { readonly locale: Locale }) {
  const [step, setStep] = useState<'write' | 'sealed' | 'open'>('write');
  const [typed, setTyped] = useState(() => amountWords(EXAMPLE_OFFER.price, locale));
  const [offer, setOffer] = useState<HiddenOffer>(EXAMPLE_OFFER);
  const [other, setOther] = useState(() => amountWords(BETTER_PRICE, locale));
  const [tried, setTried] = useState<HiddenOffer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();

  /** The typed price, or `null` with the words for what is wrong with it. */
  const priceFrom = (text: string): bigint | null => {
    const amount = readAmount(text, locale);
    const price = amount.ok && isPrice(amount.stroops) ? amount.stroops : null;
    setProblem(price !== null ? null : amount.ok ? t('offers.refusedPrice', locale) : amountProblemWords(amount.problem, locale));
    return price;
  };
  const seal = (event: FormEvent) => {
    event.preventDefault();
    const price = priceFrom(typed);
    if (price === null) return;
    setOffer({ ...offer, price });
    setStep('sealed');
  };
  const tryOther = (event: FormEvent) => {
    event.preventDefault();
    const price = priceFrom(other);
    setTried(price === null ? null : { ...offer, price });
  };
  const startAgain = () => {
    setOffer({ ...offer, code: newOpeningCode() });
    setTried(null);
    setProblem(null);
    setStep('write');
  };

  const offers = asSealed(step === 'write' ? EXAMPLE_OTHERS : [...EXAMPLE_OTHERS, offer], step === 'open');
  const best = lowestOf(offers);
  const part = step === 'open' ? 'opening' : 'sealing';
  const names = new Map([
    [EXAMPLE_OTHERS[0].bidder, t('offers.exampleAda', locale)],
    [EXAMPLE_OTHERS[1].bidder, t('offers.exampleBora', locale)],
    [offer.bidder, t('offers.envelopeYours', locale)],
  ]);
  const who = (bidder: string) => names.get(bidder) ?? bidder;
  const sealedAs = fingerprintOfOffer(offer) ?? '';
  const triedAs = tried === null ? null : fingerprintOfOffer(tried);
  const wrong = problem === null ? null : <NoticeLine kind="flag">{problem}</NoticeLine>;

  return (
    <div className="so-desk">
      <div className="so-main">
        <RequestHead
          above={<Badge className="so-badge">{t('offers.exampleBadge', locale)}</Badge>}
          locale={locale}
          notes={[t('offers.examplePart1', locale), t('offers.examplePart2', locale), t('offers.examplePart3', locale)]}
          part={part}
          status={statusWords({ part, offerCount: offers.length, openedCount: step === 'open' ? offers.length : 0, best }, who, offer.bidder, locale)}
          title={t('offers.exampleTitle', locale)}
        />
        <Envelopes best={best} free={step === 'write' ? t('offers.envelopeYours', locale) : null} locale={locale} mine={offer.bidder} offers={offers} part={part} who={who} />
      </div>
      <aside className="so-side">
        {step === 'write' ? (
          <form className="so-form" onSubmit={seal}>
            <h3>{t('offers.exampleWrite', locale)}</h3>
            <label className="so-label" htmlFor={`${id}-price`}>
              {t('offers.price', locale)}
            </label>
            <Input autoComplete="off" className="so-price" id={`${id}-price`} inputMode="decimal" onChange={(event) => setTyped(event.target.value)} value={typed} />
            {wrong}
            <div>
              <p className="so-line-label">{t('offers.exampleCode', locale)}</p>
              <p className="so-line">{openingLine(offer).split(' · ')[1]}</p>
            </div>
            <Button size="lg" type="submit">
              {t('offers.exampleSeal', locale)}
            </Button>
          </form>
        ) : null}
        {step === 'sealed' ? (
          <div className="so-form">
            <h3>{t('offers.exampleSealed', locale)}</h3>
            <Fingerprint label={t('offers.fingerprint', locale)} value={sealedAs} />
            <p>{t('offers.exampleSealedWhy', locale)}</p>
            <Button onClick={() => setStep('open')} size="lg">
              {t('offers.exampleOpen', locale)}
            </Button>
          </div>
        ) : null}
        {step === 'open' ? (
          <form className="so-form" onSubmit={tryOther}>
            <h3>{t('offers.exampleOpened', locale)}</h3>
            <p>{t('offers.exampleOpenedWhy', locale, { price: moneyWords(offer.price, locale) })}</p>
            <label className="so-label" htmlFor={`${id}-other`}>
              {t('offers.exampleOther', locale)}
            </label>
            <Input
              autoComplete="off"
              className="so-price"
              id={`${id}-other`}
              inputMode="decimal"
              onChange={(event) => {
                setOther(event.target.value);
                setTried(null);
              }}
              value={other}
            />
            {wrong}
            <div className="so-buttons">
              <Button size="lg" type="submit">
                {t('offers.exampleTry', locale)}
              </Button>
              <Button onClick={startAgain} size="lg" variant="outline">
                {t('offers.exampleAgain', locale)}
              </Button>
            </div>
            {tried === null || triedAs === null ? null : triedAs === sealedAs ? (
              <NoticeLine kind="done">{t('offers.exampleSame', locale)}</NoticeLine>
            ) : (
              <>
                <NoticeLine kind="refused">{t('offers.exampleRefused', locale, { price: moneyWords(tried.price, locale) })}</NoticeLine>
                <Fingerprint label={t('offers.exampleSealedAs', locale)} value={sealedAs} />
                <Fingerprint label={t('offers.exampleTriedAs', locale, { price: moneyWords(tried.price, locale) })} value={triedAs} />
              </>
            )}
          </form>
        ) : null}
        <p className="so-small">{t('offers.exampleHere', locale)}</p>
      </aside>
    </div>
  );
}

function Fingerprint({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <p className="so-line-label">{label}</p>
      <p className="so-fours">
        {inFours(value).map((four, at) => (
          <span key={at}>{four} </span>
        ))}
      </p>
    </div>
  );
}
