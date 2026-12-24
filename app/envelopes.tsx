/**
 * The row of envelopes: one for each sealed offer, in the order they were
 * sealed. An envelope is closed with red wax while its price is hidden, shows
 * the price on its letter once it is open, and is grey when nobody opened it in
 * time. The lowest price so far has a green letter.
 */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { BestOffer, RequestPart, TenderOffer } from '../lib/stellar/tender.ts';

import { amountWords } from './offer-words.ts';

type State = 'sealed' | 'open' | 'never' | 'free';

const WAX = 'M80 77c5-2 9 1 13 3 4 3 3 7 5 11 1 5-3 7-5 11-3 4-8 3-12 5-5 1-8-3-12-5-4-3-3-8-4-12 0-5 3-7 5-10 3-3 6-2 10-3z';

function Drawing({ state, price }: { readonly state: State; readonly price: string | null }) {
  const open = state === 'open';
  return (
    <div className="so-drawing">
      <svg aria-hidden="true" className="so-back" viewBox="0 0 160 140">
        {open ? <path className="so-flap" d="M2 56 80 6l78 50z" /> : null}
        <path className="so-inside" d="M2 56h156v82H2z" />
      </svg>
      {price === null ? null : <p className="so-letter">{price}</p>}
      <svg aria-hidden="true" className="so-front" viewBox="0 0 160 140">
        <path className="so-pocket" d="M2 56 80 104l78-48v82H2z" />
        {state === 'free' ? null : <path className="so-fold" d="M2 138 66 95M158 138 94 95" />}
        {open ? null : <path className="so-flap" d="M2 56h156L80 100z" />}
        {state === 'sealed' || state === 'never' ? (
          <g className="so-wax">
            <path d={WAX} />
            <circle cx="80" cy="92" r="8.5" />
          </g>
        ) : null}
      </svg>
    </div>
  );
}

const inShort = (fingerprint: string) => `${fingerprint.slice(0, 4)}…${fingerprint.slice(-4)}`;

export function Envelopes(props: {
  readonly offers: readonly TenderOffer[];
  readonly part: RequestPart;
  readonly best: BestOffer | null;
  /** How a wallet is named under its envelope. */
  readonly who: (wallet: string) => string;
  /** The person's own wallet, when there is one. */
  readonly mine: string | null;
  /** The words under one more, empty envelope, or `null` for none. */
  readonly free: string | null;
  readonly locale: Locale;
}) {
  const { offers, part, best, locale } = props;
  return (
    <ol aria-label={t('offers.envelopes', locale)} className="so-row" tabIndex={0}>
      {offers.map((offer) => {
        const state: State = offer.price !== null ? 'open' : part === 'finished' ? 'never' : 'sealed';
        const lowest = offer.price !== null && best?.bidder === offer.bidder;
        const words = {
          sealed: t('offers.envelopeSealed', locale),
          never: t('offers.envelopeNever', locale),
          open: !lowest ? t('offers.envelopeOpened', locale) : part === 'finished' ? t('offers.envelopeBest', locale) : t('offers.envelopeBestSoFar', locale),
        }[state];
        return (
          <li className="so-offer" data-lowest={lowest ? '' : undefined} data-mine={offer.bidder === props.mine ? '' : undefined} data-state={state} key={offer.bidder}>
            <Drawing price={offer.price === null ? null : amountWords(offer.price, locale)} state={state} />
            <p className="so-who" title={offer.bidder}>
              {offer.place}. {props.who(offer.bidder)}
            </p>
            <p className="so-state">{words}</p>
            {offer.price === null ? (
              <p className="so-print" title={offer.fingerprint}>
                <span className="sr-only">{t('offers.fingerprint', locale)} </span>
                {inShort(offer.fingerprint)}
              </p>
            ) : null}
          </li>
        );
      })}
      {props.free === null ? null : (
        <li className="so-offer" data-state="free">
          <Drawing price={null} state="free" />
          <p className="so-who">{props.free}</p>
        </li>
      )}
    </ol>
  );
}
