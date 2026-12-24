'use client';

/**
 * The working page once the contract is published: one request with its
 * envelopes, what the connected wallet can do with it, and the wallet. It keeps
 * what these share: the wallet, the reading, and the one change under way. How a
 * change ended is told here, because the button that started it is often gone by then.
 */

import { useCallback, useState } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { OFFERS_MOST, readBoard } from '../lib/stellar/tender.ts';
import type { TenderBoard } from '../lib/stellar/tender.ts';

import { BuyerDesk } from './buyer-desk.tsx';
import { Envelopes } from './envelopes.tsx';
import { ExampleDesk } from './example-desk.tsx';
import { HeldChangeLine, useHeldChange } from './held-change.tsx';
import { MyOffer } from './my-offer.tsx';
import { NoticeLine } from './notice-line.tsx';
import { momentWords, refusalWords, statusWords } from './offer-words.ts';
import { useReading } from './reading.ts';
import { RequestHead } from './request-head.tsx';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import { OutcomeLine, WalletCard } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

export function TenderArea({ contractId, locale }: { readonly contractId: string; readonly locale: Locale }) {
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  const [working, setWorking] = useState(false);
  const [changes, setChanges] = useState(0);
  /** The number of the request on show, or `null` for the newest one. */
  const [shown, setShown] = useState<number | null>(null);
  const address = wallet.kind === 'connected' ? wallet.address : null;

  const { state, again } = useReading<TenderBoard>(`${contractId} ${shown ?? 'newest'}`, () => readBoard(contractId, shown));
  const onChanged = useCallback(async () => {
    setChanges((count) => count + 1);
    await again();
  }, [again]);
  const held = useHeldChange(address, () => void onChanged());
  const busy = working || held.hash !== null;
  const change = useChange({ busy, onBusy: setWorking, holds: held.holds, wentThrough: held.wentThrough, onChanged }, (end) => refusalWords(end, locale));

  const board = state.kind === 'read' ? state.value : null;
  const missed = state.kind === 'problem' ? state.reason : state.kind === 'read' ? state.missed : null;
  const show = (number: number | null) => {
    change.clear();
    setShown(number);
  };

  if (missed === 'contract-not-found') {
    return (
      <>
        <div className="so-missed">
          <NoticeLine kind="flag">{t('offers.gone', locale)}</NoticeLine>
        </div>
        <ExampleDesk locale={locale} />
      </>
    );
  }

  const noMoney = wallet.kind === 'connected' && wallet.testMoney === BigInt(0);
  const request = board?.request ?? null;
  const isBuyer = board !== null && board.overview.owner === address;
  const isNewest = board !== null && (request === null || request.number === board.overview.requestCount);
  /** One more, empty envelope while this wallet could still seal an offer. */
  const hasPlace = board !== null && request?.part === 'sealing' && !isBuyer && board.offers.length < OFFERS_MOST && !board.offers.some(({ bidder }) => bidder === address);
  const parts = { change, rests: busy || noMoney, locale };

  return (
    <>
      {missed === null ? null : (
        <div className="so-missed">
          <NoticeLine kind="refused">{problemWords(missed, locale)}</NoticeLine>
          <Button onClick={() => void again(true)} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </div>
      )}
      <div className="so-desk">
        <div className="so-main">
          {state.kind === 'reading' || state.kind === 'off' ? <p role="status">{t('offers.reading', locale)}</p> : null}
          {board !== null && request === null ? (
            <section className="so-head">
              <h2 className="font-heading">{t('offers.noRequest', locale)}</h2>
              <p>{t('offers.noRequestWords', locale, { wallet: shortAddress(board.overview.owner) })}</p>
            </section>
          ) : null}
          {board !== null && request !== null ? (
            <>
              <RequestHead
                above={
                  <>
                    <span>{t('offers.requestNumber', locale, { number: String(request.number) })}</span>
                    {request.number > 1 ? (
                      <Button disabled={working} onClick={() => show(request.number - 1)} size="sm" variant="outline">
                        {t('offers.earlier', locale)}
                      </Button>
                    ) : null}
                    {isNewest ? null : (
                      <Button disabled={working} onClick={() => show(request.number + 1 >= board.overview.requestCount ? null : request.number + 1)} size="sm" variant="outline">
                        {t('offers.later', locale)}
                      </Button>
                    )}
                    {request.part === 'finished' ? null : (
                      <Button disabled={working} onClick={() => void again()} size="sm" variant="outline">
                        {t('offers.readAgain', locale)}
                      </Button>
                    )}
                  </>
                }
                locale={locale}
                notes={[
                  t('offers.until', locale, { moment: momentWords(request.sealingEnds, locale) }),
                  t('offers.until', locale, { moment: momentWords(request.openingEnds, locale) }),
                  t('offers.then', locale),
                ]}
                part={request.part}
                status={statusWords(request, shortAddress, address, locale)}
                title={request.title}
              />
              <Envelopes
                best={request.best}
                free={hasPlace ? t('offers.envelopeFree', locale) : null}
                locale={locale}
                mine={address}
                offers={board.offers}
                part={request.part}
                who={(bidder) => (bidder === address ? t('offers.envelopeYours', locale) : shortAddress(bidder))}
              />
            </>
          ) : null}
        </div>
        <aside className="so-side">
          {board !== null && address !== null && isBuyer && isNewest ? (
            <BuyerDesk {...parts} contractId={contractId} key={`${address} ${board.overview.requestCount}`} newest={request} now={board.overview.now} wallet={address} />
          ) : null}
          {board !== null && address !== null && !isBuyer && request !== null ? (
            <MyOffer {...parts} about={{ contractId, number: request.number, bidder: address }} key={`${request.number} ${address}`} offers={board.offers} request={request} />
          ) : null}
          {noMoney ? <NoticeLine kind="flag">{t('offers.moneyFirst', locale)}</NoticeLine> : null}
          <OutcomeLine locale={locale} outcome={change.outcome} />
          <HeldChangeLine busy={working} held={held} locale={locale} />
          <WalletCard locale={locale} onWallet={setWallet} readAgain={changes} />
          {address === null ? null : <p className="so-small">{t('offers.turns', locale)}</p>}
        </aside>
      </div>
      {board !== null && request === null ? <ExampleDesk locale={locale} /> : null}
    </>
  );
}
