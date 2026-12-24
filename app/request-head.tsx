/** The top of a request: its title, which of its three parts it is in and until when, and how it stands. */

import type { ReactNode } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { RequestPart } from '../lib/stellar/tender.ts';

const PARTS: readonly RequestPart[] = ['sealing', 'opening', 'finished'];

export function RequestHead(props: {
  /** Above the title: the request's number, or the word that says it is an example. */
  readonly above: ReactNode;
  readonly title: string;
  readonly part: RequestPart;
  /** A line under the name of each part. */
  readonly notes: readonly [string, string, string];
  readonly status: readonly string[];
  readonly locale: Locale;
}) {
  const { part, locale } = props;
  const names = [t('offers.partSealing', locale), t('offers.partOpening', locale), t('offers.partFinished', locale)];
  return (
    <section className="so-head">
      <div className="so-above">{props.above}</div>
      <h2 className="font-heading" data-long={props.title.length > 40 ? '' : undefined}>
        {props.title}
      </h2>
      <ol aria-label={t('offers.partsLabel', locale)} className="so-parts">
        {PARTS.map((one, at) => (
          <li aria-current={one === part ? 'step' : undefined} data-past={at < PARTS.indexOf(part) ? '' : undefined} key={one}>
            <strong>{names[at]}</strong>
            <span>{props.notes[at]}</span>
          </li>
        ))}
      </ol>
      <div aria-live="polite" className="so-status">
        {props.status.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </section>
  );
}
