'use client';

/**
 * The connected wallet's own offer for the request on show: make one, look
 * after the line of a sealed one, open it, or see how it ended. A line is tried
 * here in the browser first, so a wrong one is never sent.
 */

import { useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { EXAMPLE_OFFER } from '../lib/sealed-offers/example.ts';
import { keptOffer, offerFromLine } from '../lib/sealed-offers/fingerprint.ts';
import { openingLine, outlastsThePage } from '../lib/sealed-offers/opening-code.ts';
import type { Kept, KeptFor } from '../lib/sealed-offers/opening-code.ts';
import { OFFERS_MOST, openOffer } from '../lib/stellar/tender.ts';
import type { TenderOffer, TenderRequest } from '../lib/stellar/tender.ts';

import { NoticeLine } from './notice-line.tsx';
import { momentWords, moneyWords } from './offer-words.ts';
import { OpeningLine } from './opening-line.tsx';
import { SealForm } from './seal-form.tsx';
import type { PageChange } from './use-change.ts';
import { WaitButton } from './wallet-card.tsx';

type Mine = { readonly about: KeptFor; readonly change: PageChange; readonly rests: boolean; readonly locale: Locale };

export function MyOffer(props: Mine & { readonly request: TenderRequest; readonly offers: readonly TenderOffer[] }) {
  const { about, change, rests, locale, request, offers } = props;
  /** The fingerprint of the offer being replaced: once another one is sealed, this no longer names it. */
  const [replacing, setReplacing] = useState<string | null>(null);
  const mine = offers.find(({ bidder }) => bidder === about.bidder);

  if (mine === undefined) {
    if (request.part !== 'sealing') return <Panel title={t('offers.mineTitle', locale)}>{t('offers.mineNone', locale)}</Panel>;
    if (offers.length >= OFFERS_MOST) return <Panel title={t('offers.mineTitle', locale)}>{t('offers.placesFull', locale)}</Panel>;
    return <SealForm about={about} change={change} locale={locale} rests={rests} />;
  }
  if (mine.price !== null) return <Panel title={t('offers.mineTitle', locale)}>{t('offers.mineOpen', locale, { price: moneyWords(mine.price, locale) })}</Panel>;
  if (request.part === 'finished') return <Panel title={t('offers.mineTitle', locale)}>{t('offers.mineNever', locale)}</Panel>;
  if (request.part === 'opening') {
    return <OpenForm about={about} change={change} fingerprint={mine.fingerprint} locale={locale} rests={rests} until={momentWords(request.openingEnds, locale)} />;
  }
  if (replacing === mine.fingerprint) {
    return <SealForm about={about} change={change} locale={locale} onCancel={() => setReplacing(null)} rests={rests} />;
  }
  const replace = () => {
    change.clear();
    setReplacing(mine.fingerprint);
  };
  return <SealedOffer {...props} mine={mine} onReplace={replace} sealingEnds={momentWords(request.sealingEnds, locale)} />;
}

function Panel({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <div className="so-form">
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}

/** While others can still seal: the line is looked after now, because a lost one can still be put right by another offer. */
function SealedOffer(props: Mine & { readonly mine: TenderOffer; readonly sealingEnds: string; readonly onReplace: () => void }) {
  const { about, mine, rests, locale, sealingEnds } = props;
  const [shows, setShows] = useState(false);
  const kept = keptOffer(about, mine.fingerprint);
  return (
    <div className="so-form">
      <h3>{t('offers.mineTitle', locale)}</h3>
      <p>{t('offers.mineSealed', locale, { place: String(mine.place) })}</p>
      {kept === null ? (
        <NoticeLine kind="flag">{t('offers.browserLost', locale, { moment: sealingEnds })}</NoticeLine>
      ) : (
        <>
          <p>{t('offers.comeBack', locale, { moment: sealingEnds })}</p>
          {outlastsThePage(about, kept) ? <p>{t('offers.browserHasIt', locale)}</p> : <NoticeLine kind="flag">{t('offers.pageHasIt', locale)}</NoticeLine>}
          {shows ? <OpeningLine kept={kept} locale={locale} /> : null}
          <Button onClick={() => setShows(!shows)} variant="outline">
            {shows ? t('offers.hideLine', locale) : t('offers.showLine', locale)}
          </Button>
        </>
      )}
      <CopyCheck about={about} fingerprint={mine.fingerprint} locale={locale} />
      <Button className="so-replace" disabled={rests} onClick={props.onReplace} variant={kept === null ? undefined : 'outline'}>
        {t('offers.replaceTitle', locale)}
      </Button>
    </div>
  );
}

/** Why a line does not open the offer. */
function lineProblem(problem: 'not-whole' | 'another', locale: Locale): string {
  return problem === 'another' ? t('offers.lineOther', locale) : t('offers.lineNotWhole', locale, { example: openingLine(EXAMPLE_OFFER) });
}

/** Tries the person's own copy of the line against the sealed fingerprint, here in the browser. */
function CopyCheck({ about, fingerprint, locale }: { readonly about: KeptFor; readonly fingerprint: string; readonly locale: Locale }) {
  const [line, setLine] = useState('');
  const [found, setFound] = useState<Kept | 'not-whole' | 'another' | null>(null);
  const id = useId();
  const check = (event: FormEvent) => {
    event.preventDefault();
    setFound(offerFromLine(about, fingerprint, line));
  };
  return (
    <form className="so-check" onSubmit={check}>
      <label className="so-label" htmlFor={id}>
        {t('offers.checkField', locale)}
      </label>
      <div className="so-check-row">
        <Input
          autoComplete="off"
          id={id}
          onChange={(event) => {
            setLine(event.target.value);
            setFound(null);
          }}
          spellCheck={false}
          value={line}
        />
        <Button type="submit" variant="outline">
          {t('offers.checkAction', locale)}
        </Button>
      </div>
      {found === null ? null : typeof found === 'string' ? (
        <NoticeLine kind="refused">{lineProblem(found, locale)}</NoticeLine>
      ) : (
        <NoticeLine kind="done">{t('offers.checkFits', locale)}</NoticeLine>
      )}
    </form>
  );
}

function OpenForm(props: Mine & { readonly fingerprint: string; readonly until: string }) {
  const { about, change, fingerprint, rests, locale } = props;
  const [line, setLine] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const kept = keptOffer(about, fingerprint);

  const open = (event: FormEvent) => {
    event.preventDefault();
    if (rests) return;
    const offer = kept ?? offerFromLine(about, fingerprint, line);
    if (typeof offer === 'string') return setProblem(lineProblem(offer, locale));
    setProblem(null);
    const done = t('offers.opened', locale, { price: moneyWords(offer.price, locale) });
    void change.start((onStage) => openOffer(about.contractId, about.bidder, about.number, offer.price, offer.code, onStage), done, () => setLine(''));
  };

  return (
    <form className="so-form" onSubmit={open}>
      <h3>{t('offers.openTitle', locale)}</h3>
      {kept !== null ? (
        <p>{t('offers.openKept', locale, { price: moneyWords(kept.price, locale) })}</p>
      ) : (
        <>
          <label className="so-label" htmlFor={id}>
            {t('offers.openPaste', locale)}
          </label>
          <Input autoComplete="off" disabled={rests} id={id} onChange={(event) => setLine(event.target.value)} spellCheck={false} value={line} />
          {problem === null ? null : <NoticeLine kind="refused">{problem}</NoticeLine>}
        </>
      )}
      <WaitButton busy={rests} locale={locale} size="lg" type="submit" wait={change.wait}>
        {t('offers.open', locale)}
      </WaitButton>
      <p>{t('offers.openShows', locale, { moment: props.until })}</p>
      {kept === null ? <p className="so-small">{t('offers.openLost', locale)}</p> : null}
    </form>
  );
}
