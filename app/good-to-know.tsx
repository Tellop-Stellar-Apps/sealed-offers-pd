/** What sealed offers can and cannot do, said plainly, before and after publishing. */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

export function GoodToKnow({ locale }: { readonly locale: Locale }) {
  return (
    <section className="so-know">
      <h2 className="font-heading">{t('offers.knowTitle', locale)}</h2>
      <ul>
        <li>
          <h3>{t('offers.knowSeenTitle', locale)}</h3>
          <p>{t('offers.knowSeen', locale)}</p>
        </li>
        <li>
          <h3>{t('offers.knowClosedTitle', locale)}</h3>
          <p>{t('offers.knowClosed', locale)}</p>
        </li>
        <li>
          <h3>{t('offers.knowWalletsTitle', locale)}</h3>
          <p>{t('offers.knowWallets', locale)}</p>
        </li>
        <li>
          <h3>{t('offers.knowBuyerTitle', locale)}</h3>
          <p>{t('offers.knowBuyer', locale)}</p>
        </li>
      </ul>
      <p className="so-small">{t('offers.knowTest', locale)}</p>
    </section>
  );
}
