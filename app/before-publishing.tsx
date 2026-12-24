'use client';

/** Under the example until the contract is published: what to do next, and the wallet that the buyer's value needs. */

import { useState } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { PublishGuide } from './publish-guide.tsx';
import { WalletCard } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

export function BeforePublishing({ locale }: { readonly locale: Locale }) {
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  return (
    <div className="so-next">
      <PublishGuide locale={locale} values={[{ input: 'owner', words: t('offers.guideOwner', locale), copy: 'own-wallet' }]} wallet={wallet} />
      <WalletCard locale={locale} onWallet={setWallet} />
    </div>
  );
}
