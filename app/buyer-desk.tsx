'use client';

/** The buyer's part: open the next request once none is running. The two ends are shown first, because a request can never be changed. */

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { HOURS_MOST, isTitle, openRequest } from '../lib/stellar/tender.ts';
import type { TenderRequest } from '../lib/stellar/tender.ts';

import { NoticeLine } from './notice-line.tsx';
import { momentWords } from './offer-words.ts';
import type { PageChange } from './use-change.ts';
import { WaitButton } from './wallet-card.tsx';

const HOUR = 3_600;

/** Whole hours the contract takes, or `null`. */
function hoursFrom(typed: string): number | null {
  const text = typed.trim();
  const hours = /^[0-9]{1,3}$/u.test(text) ? Number(text) : 0;
  return hours >= 1 && hours <= HOURS_MOST ? hours : null;
}

/** The network's time now: the last reading's, and what has passed since on this computer's clock. The form can stay open for hours. */
function useNow(atReading: number): number {
  const [read, setRead] = useState(() => ({ atReading, here: Date.now() }));
  if (read.atReading !== atReading) setRead({ atReading, here: Date.now() });
  return atReading + Math.floor((Date.now() - read.here) / 1000);
}

export function BuyerDesk(props: {
  readonly contractId: string;
  readonly wallet: string;
  /** The newest request, or `null` before the first one. */
  readonly newest: TenderRequest | null;
  /** The network's time at the last reading. */
  readonly now: number;
  readonly change: PageChange;
  readonly rests: boolean;
  readonly locale: Locale;
}) {
  const { newest, change, rests, locale } = props;
  const [title, setTitle] = useState('');
  const [sealing, setSealing] = useState('24');
  const [opening, setOpening] = useState('24');
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const now = useNow(props.now);

  if (newest !== null && newest.part !== 'finished') {
    return (
      <div className="so-form">
        <p>{t('offers.buyerIntro', locale)}</p>
        <p>{t('offers.buyerWaits', locale, { moment: momentWords(newest.openingEnds, locale) })}</p>
      </div>
    );
  }

  const [sealingHours, openingHours] = [hoursFrom(sealing), hoursFrom(opening)];
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (rests) return;
    const words = title.trim();
    if (!isTitle(words)) return setProblem(t('offers.titleWrong', locale));
    if (sealingHours === null || openingHours === null) return setProblem(t('offers.hoursWrong', locale));
    setProblem(null);
    void change.start((onStage) => openRequest(props.contractId, props.wallet, words, sealingHours, openingHours, onStage), t('offers.requestOpened', locale), () => setTitle(''));
  };

  return (
    <form className="so-form" onSubmit={open}>
      <h3>{t('offers.buyerTitle', locale)}</h3>
      <p>{t('offers.buyerIntro', locale)}</p>
      <label className="so-label" htmlFor={`${id}-title`}>
        {t('offers.titleField', locale)}
      </label>
      <Input autoComplete="off" disabled={rests} id={`${id}-title`} onChange={(event) => setTitle(event.target.value)} placeholder={t('offers.titlePlaceholder', locale)} value={title} />
      <div className="so-hours">
        <div>
          <label className="so-label" htmlFor={`${id}-sealing`}>
            {t('offers.sealingHours', locale)}
          </label>
          <Input autoComplete="off" disabled={rests} id={`${id}-sealing`} inputMode="numeric" onChange={(event) => setSealing(event.target.value)} value={sealing} />
        </div>
        <div>
          <label className="so-label" htmlFor={`${id}-opening`}>
            {t('offers.openingHours', locale)}
          </label>
          <Input autoComplete="off" disabled={rests} id={`${id}-opening`} inputMode="numeric" onChange={(event) => setOpening(event.target.value)} value={opening} />
        </div>
      </div>
      {sealingHours === null || openingHours === null ? null : (
        <p>
          {t('offers.requestPlan', locale, {
            sealing: momentWords(now + sealingHours * HOUR, locale),
            opening: momentWords(now + (sealingHours + openingHours) * HOUR, locale),
          })}
        </p>
      )}
      {problem === null ? null : <NoticeLine kind="flag">{problem}</NoticeLine>}
      <WaitButton busy={rests} locale={locale} size="lg" type="submit" wait={change.wait}>
        {t('offers.openRequest', locale)}
      </WaitButton>
      <p className="so-small">{t('offers.requestFixed', locale)}</p>
    </form>
  );
}
