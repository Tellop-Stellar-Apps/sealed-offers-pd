'use client';

/**
 * The one line that opens an offer, shown whole with a button that copies it.
 * It is drawn only in the bidder's own browser and handed to nothing but the
 * clipboard.
 */

import { Copy } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { openingLine } from '../lib/sealed-offers/opening-code.ts';
import type { Kept } from '../lib/sealed-offers/opening-code.ts';

export function OpeningLine({ kept, locale }: { readonly kept: Kept; readonly locale: Locale }) {
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);
  const line = openingLine(kept);
  const [price, code] = line.split(' · ');

  const copy = async () => {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(line);
      setCopied('copied');
    } catch {
      setCopied('failed');
    }
  };

  return (
    <div className="so-line-box">
      <p className="so-line-label">{t('offers.line', locale)}</p>
      <p className="so-line">
        <span>{price} · </span>
        {code}
      </p>
      <Button onClick={() => void copy()} variant="outline">
        <Copy aria-hidden="true" data-icon="inline-start" />
        {t('offers.copyLine', locale)}
      </Button>
      <p className="so-small" role="status">
        {copied === 'copied' ? t('offers.copied', locale) : null}
        {copied === 'failed' ? t('offers.copyFailed', locale) : null}
      </p>
    </div>
  );
}
