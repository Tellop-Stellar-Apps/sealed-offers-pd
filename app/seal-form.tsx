'use client';

/**
 * Making an offer, in two steps. First the price: the page makes a new opening
 * code for it and this browser keeps both, before anything is sealed. The form
 * says so, and who can find them, before that press. Then the line to keep: the
 * seal button works only once the person says that they have a copy of their
 * own, and only the fingerprint goes to the wallet.
 */

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { fingerprintOfOffer } from '../lib/sealed-offers/fingerprint.ts';
import { keepLine, newOpeningCode } from '../lib/sealed-offers/opening-code.ts';
import type { Kept, KeptFor } from '../lib/sealed-offers/opening-code.ts';
import { isPrice, sealOffer } from '../lib/stellar/tender.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { NoticeLine } from './notice-line.tsx';
import { OpeningLine } from './opening-line.tsx';
import type { PageChange } from './use-change.ts';
import { WaitButton } from './wallet-card.tsx';

export function SealForm(props: {
  readonly about: KeptFor;
  readonly change: PageChange;
  /** Another change is under way, or the wallet cannot pay for one. */
  readonly rests: boolean;
  /** Goes back to the offer that is already sealed, when there is one. */
  readonly onCancel?: () => void;
  readonly locale: Locale;
}) {
  const { about, change, rests, onCancel, locale } = props;
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** The line made for the price; `lasts` says whether this browser keeps it. */
  const [made, setMade] = useState<{ readonly kept: Kept; readonly lasts: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const priceId = useId();
  const keepTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (made !== null) keepTitle.current?.focus();
  }, [made]);

  const makeLine = (event: FormEvent) => {
    event.preventDefault();
    const amount = readAmount(typed, locale);
    if (!amount.ok) return setProblem(amountProblemWords(amount.problem, locale));
    if (!isPrice(amount.stroops)) return setProblem(t('offers.refusedPrice', locale));
    setProblem(null);
    change.clear();
    setCopied(false);
    const kept = { price: amount.stroops, code: newOpeningCode() };
    setMade({ kept, lasts: keepLine(about, kept) });
  };

  const seal = () => {
    const fingerprint = made === null ? null : fingerprintOfOffer({ ...about, ...made.kept });
    if (!copied || rests || fingerprint === null) return;
    void change.start((onStage) => sealOffer(about.contractId, about.bidder, about.number, fingerprint, onStage), t('offers.sealed', locale));
  };

  if (made === null) {
    return (
      <form className="so-form" onSubmit={makeLine}>
        <h3>{onCancel === undefined ? t('offers.sealTitle', locale) : t('offers.replaceTitle', locale)}</h3>
        {onCancel === undefined ? null : <p>{t('offers.replaceNote', locale)}</p>}
        <label className="so-label" htmlFor={priceId}>
          {t('offers.price', locale)}
        </label>
        <Input autoComplete="off" className="so-price" disabled={rests} id={priceId} inputMode="decimal" onChange={(event) => setTyped(event.target.value)} value={typed} />
        {problem === null ? null : <NoticeLine kind="flag">{problem}</NoticeLine>}
        <p className="so-small">{t('offers.browserWillKeep', locale)}</p>
        <div className="so-buttons">
          <Button disabled={rests} size="lg" type="submit">
            {t('offers.makeLine', locale)}
          </Button>
          {onCancel === undefined ? null : (
            <Button disabled={rests} onClick={onCancel} size="lg" variant="outline">
              {t('offers.cancel', locale)}
            </Button>
          )}
        </div>
        <p className="so-small">{t('offers.staysHere', locale)}</p>
      </form>
    );
  }

  return (
    <div className="so-form">
      <h3 ref={keepTitle} tabIndex={-1}>
        {t('offers.keepTitle', locale)}
      </h3>
      <OpeningLine kept={made.kept} locale={locale} />
      <p>
        <strong>{t('offers.keepWhy', locale)}</strong> {t('offers.keepThen', locale)}
      </p>
      {made.lasts ? <p className="so-small">{t('offers.browserKeeps', locale)}</p> : <NoticeLine kind="flag">{t('offers.browserKeepsNot', locale)}</NoticeLine>}
      <label className="so-tick">
        <Checkbox checked={copied} className="so-box" disabled={rests} onCheckedChange={(checked: boolean) => setCopied(checked)} />
        {t('offers.kept', locale)}
      </label>
      <div className="so-buttons">
        <WaitButton busy={rests || !copied} locale={locale} onClick={seal} size="lg" wait={change.wait}>
          {t('offers.seal', locale)}
        </WaitButton>
        <Button disabled={rests} onClick={() => setMade(null)} size="lg" variant="outline">
          {t('offers.changePrice', locale)}
        </Button>
      </div>
      <p className="so-small">{t('offers.sealShows', locale)}</p>
    </div>
  );
}
