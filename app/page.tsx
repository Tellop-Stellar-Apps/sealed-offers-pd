/**
 * The first page of Sealed Offers. The requests and the offers live in the
 * `tender` contract; its address comes from the record that Tellop writes when
 * the person publishes it, read here on every request. This server code asks no
 * network and never sees a price: every question to Stellar goes out from the browser.
 */

import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { BeforePublishing } from './before-publishing.tsx';
import { ExampleDesk } from './example-desk.tsx';
import { GoodToKnow } from './good-to-know.tsx';
import { TenderArea } from './tender-area.tsx';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('tender');

  return (
    <main className="so-page" data-tellop-app-marker="ok">
      <header className="so-title">
        <h1 className="font-heading">{t('app.title', locale)}</h1>
        <p>{t('app.tagline', locale)}</p>
        <Badge variant="outline">{t('stellar.testNetwork', locale)}</Badge>
      </header>

      {/* A contract published again has a new address: the working part starts afresh for it. */}
      {record.published ? (
        <TenderArea contractId={record.contractId} key={record.contractId} locale={locale} />
      ) : (
        <>
          <ExampleDesk locale={locale} />
          <BeforePublishing locale={locale} />
        </>
      )}
      <GoodToKnow locale={locale} />
    </main>
  );
}
