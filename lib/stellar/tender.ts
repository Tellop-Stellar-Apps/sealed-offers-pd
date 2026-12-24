/**
 * The app's calls to its `tender` contract (`contracts/tender/`): a buyer's
 * requests, and the sealed offers for them.
 *
 *  - Readings, nothing signed: {@link readOverview}, {@link readCurrent},
 *    {@link readRequest} and {@link readOffers}; {@link readBoard} asks for all a page shows.
 *  - Changes, signed in the connected wallet: {@link openRequest},
 *    {@link sealOffer} and {@link openOffer}.
 *
 * Every answer from the network is checked for its shape; any other shape is
 * `unexpected-answer`. A price is a `bigint` of the test money's smallest units,
 * a time is the network's own clock in seconds. The contract's address comes
 * from `loadContractRecord('tender')` on the server; never written here.
 */

import { changeContract } from './change.ts';
import type { ChangeEnd, OnStage } from './change.ts';
import { readContract } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { isRecord } from './http.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/* The contract's own limits (`contracts/tender/src/lib.rs`). */
/** The longest title, in bytes: a letter such as ş or ğ counts as two. */
export const TITLE_MOST_BYTES = 160;
/** The longest sealing and the longest opening, in hours. */
export const HOURS_MOST = 336;
/** The most wallets that can seal an offer for one request. */
export const OFFERS_MOST = 25;
/** The highest price, 1,000,000,000 test XLM; the lowest is the smallest unit. */
export const HIGHEST_PRICE = BigInt('10000000000000000');
/** The shortest and the longest opening code the contract takes, in bytes. */
export const CODE_LEAST_BYTES = 24;
export const CODE_MOST_BYTES = 64;

/** Why the contract said no: the `code` beside `call-refused`. */
export const TENDER_REFUSALS = Object.freeze({
  titleOutOfRange: 900,
  hoursOutOfRange: 901,
  requestStillRunning: 902,
  noSuchRequest: 903,
  ownerCannotOffer: 904,
  sealingOver: 905,
  fingerprintNotValid: 906,
  alreadySealed: 907,
  noPlaceLeft: 908,
  sealingNotOver: 909,
  openingOver: 910,
  noOfferSealed: 911,
  alreadyOpened: 912,
  priceOutOfRange: 913,
  codeOutOfRange: 914,
  doesNotMatch: 915,
});

/** A reading that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type TenderProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

/** The contract at one moment. */
export type TenderOverview = {
  /** The buyer's wallet: only it opens a request, and it makes no offer. */
  readonly owner: string;
  /** How many requests there have been: the newest one's number. */
  readonly requestCount: number;
  /** The network's time at this reading. */
  readonly now: number;
};

/** Sealing, then opening, then finished: worked out by the contract, never from this computer's clock. */
export type RequestPart = 'sealing' | 'opening' | 'finished';

export type BestOffer = { readonly bidder: string; readonly price: bigint };

/** One request. */
export type TenderRequest = {
  readonly number: number;
  readonly title: string;
  readonly askedAt: number;
  /** The first second of the opening. */
  readonly sealingEnds: number;
  /** The first second after the opening. */
  readonly openingEnds: number;
  readonly part: RequestPart;
  readonly offerCount: number;
  readonly openedCount: number;
  /** The best offer opened so far; the final one once the request is finished; `null` while none is open. */
  readonly best: BestOffer | null;
};

/** One wallet's offer for a request. */
export type TenderOffer = {
  /** 1 for the offer that was sealed first: of two equal prices the smaller place wins. */
  readonly place: number;
  readonly bidder: string;
  /** 64 characters of 0 to 9 and a to f. */
  readonly fingerprint: string;
  /** `null` until the bidder opens the offer. */
  readonly price: bigint | null;
};

export type OverviewReading = { readonly ok: true; readonly overview: TenderOverview } | TenderProblem;
/** `request` is `null` when there is none: before the first one, or for a number nobody used yet. */
export type RequestReading = { readonly ok: true; readonly request: TenderRequest | null } | TenderProblem;
export type OffersReading = { readonly ok: true; readonly offers: readonly TenderOffer[] } | TenderProblem;

/** What a page shows at one time: the contract, one request and that request's offers. */
export type TenderBoard = { readonly overview: TenderOverview; readonly request: TenderRequest | null; readonly offers: readonly TenderOffer[] };
export type BoardReading = ({ readonly ok: true } & TenderBoard) | TenderProblem;

const UNEXPECTED: TenderProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });

function problemOf(answer: { readonly reason: StellarProblem; readonly code?: number }): TenderProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

/* ------------------------------------------------------------------------ */
/* What the contract takes                                                  */
/* ------------------------------------------------------------------------ */

const bytesIn = (text: string) => new TextEncoder().encode(text).length;

/** Whether `title` is one a request can have. */
export function isTitle(title: string): boolean {
  return title !== '' && bytesIn(title) <= TITLE_MOST_BYTES;
}

/** Whether `price` is one an offer can be opened with. */
export function isPrice(price: unknown): price is bigint {
  return typeof price === 'bigint' && price > BigInt(0) && price <= HIGHEST_PRICE;
}

/** Whether `text` is a fingerprint as the contract takes it: no capital letters. */
export function isFingerprint(text: unknown): text is string {
  return typeof text === 'string' && /^[0-9a-f]{64}$/u.test(text);
}

/* ------------------------------------------------------------------------ */
/* Shapes                                                                   */
/* ------------------------------------------------------------------------ */

/** A whole number as the network gives a 32-bit one. */
function isWhole(value: unknown, least = 0, most = 4_294_967_295): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= least && value <= most;
}

/** A second as a number: the network gives a `bigint`. The largest is the last one a date can show. */
function secondOf(value: unknown): number | null {
  return typeof value === 'bigint' && value >= BigInt(0) && value <= BigInt(8_640_000_000_000) ? Number(value) : null;
}

function isAddress(value: unknown): value is string {
  return isAccountAddress(value) || isContractAddress(value);
}

const PARTS: Readonly<Record<string, RequestPart>> = Object.freeze({ Sealing: 'sealing', Opening: 'opening', Finished: 'finished' });

/** The contract answers a part as a list of its one name. */
function partFrom(value: unknown): RequestPart | null {
  if (!Array.isArray(value) || value.length !== 1 || typeof value[0] !== 'string') return null;
  return Object.hasOwn(PARTS, value[0]) ? PARTS[value[0]] : null;
}

function overviewFrom(value: unknown): TenderOverview | null {
  if (!isRecord(value)) return null;
  const { owner, request_count: requestCount } = value;
  const now = secondOf(value.now);
  return isAddress(owner) && isWhole(requestCount) && now !== null ? { owner, requestCount, now } : null;
}

function requestFrom(value: unknown): TenderRequest | null {
  if (!isRecord(value)) return null;
  const { number, title, offer_count: offerCount, opened_count: openedCount, best_bidder: bidder, best_price: price } = value;
  const [askedAt, sealingEnds, openingEnds] = [value.asked_at, value.sealing_ends, value.opening_ends].map(secondOf);
  const part = partFrom(value.part);
  if (!isWhole(number, 1) || typeof title !== 'string' || !isTitle(title) || part === null) return null;
  if (askedAt === null || sealingEnds === null || openingEnds === null || askedAt >= sealingEnds || sealingEnds >= openingEnds) return null;
  if (!isWhole(offerCount, 0, OFFERS_MOST) || !isWhole(openedCount, 0, part === 'sealing' ? 0 : offerCount)) return null;
  let best: BestOffer | null = null;
  if (openedCount > 0) {
    if (!isAddress(bidder) || !isPrice(price)) return null;
    best = { bidder, price };
  } else if (!isNothing(bidder) || !isNothing(price)) return null;
  return { number, title, askedAt, sealingEnds, openingEnds, part, offerCount, openedCount, best };
}

function isNothing(value: unknown): value is null | undefined {
  return value === null || value === undefined;
}

function offerFrom(value: unknown, place: number): TenderOffer | null {
  if (!isRecord(value)) return null;
  const { bidder, fingerprint, price } = value;
  if (!isAddress(bidder) || !(fingerprint instanceof Uint8Array) || fingerprint.length !== 32) return null;
  // The contract writes 0 for an offer that is still closed.
  const closed = price === BigInt(0);
  if (!closed && !isPrice(price)) return null;
  const written = Array.from(fingerprint, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { place, bidder, fingerprint: written, price: closed ? null : price };
}

const address = (value: string): ContractArgument => ({ type: 'address', value });
const whole = (value: number): ContractArgument => ({ type: 'u32', value: BigInt(value) });
const text = (value: string): ContractArgument => ({ type: 'string', value });

/* ------------------------------------------------------------------------ */
/* Readings                                                                 */
/* ------------------------------------------------------------------------ */

/** The buyer's wallet, how many requests there have been, and the network's clock. */
export async function readOverview(contractId: string, endpoints?: Endpoints): Promise<OverviewReading> {
  const reading = await readContract(contractId, 'overview', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const overview = overviewFrom(reading.value);
  return overview === null ? UNEXPECTED : { ok: true, overview };
}

async function requestFor(contractId: string, number: number | null, endpoints?: Endpoints): Promise<RequestReading> {
  const reading = await (number === null
    ? readContract(contractId, 'current', [], endpoints)
    : readContract(contractId, 'request', [whole(number)], endpoints));
  if (!reading.ok) return problemOf(reading);
  if (isNothing(reading.value)) return { ok: true, request: null };
  const request = requestFrom(reading.value);
  return request === null || (number !== null && request.number !== number) ? UNEXPECTED : { ok: true, request };
}

/** The newest request, running or finished, or `null` before the first one. */
export function readCurrent(contractId: string, endpoints?: Endpoints): Promise<RequestReading> {
  return requestFor(contractId, null, endpoints);
}

/** One request by its number, also an old one. */
export async function readRequest(contractId: string, number: number, endpoints?: Endpoints): Promise<RequestReading> {
  return isWhole(number, 1) ? requestFor(contractId, number, endpoints) : { ok: false, reason: 'invalid-value' };
}

/** A request's offers in the order they were sealed; none for a number nobody used yet. */
export async function readOffers(contractId: string, number: number, endpoints?: Endpoints): Promise<OffersReading> {
  if (!isWhole(number, 1)) return { ok: false, reason: 'invalid-value' };
  const reading = await readContract(contractId, 'offers', [whole(number)], endpoints);
  if (!reading.ok) return problemOf(reading);
  if (!Array.isArray(reading.value) || reading.value.length > OFFERS_MOST) return UNEXPECTED;
  const offers: TenderOffer[] = [];
  for (const item of reading.value) {
    const offer = offerFrom(item, offers.length + 1);
    if (offer === null || offers.some(({ bidder }) => bidder === offer.bidder)) return UNEXPECTED;
    offers.push(offer);
  }
  return { ok: true, offers };
}

/** The request with this number, or the newest one for `null`, with its offers and the contract's overview. */
export async function readBoard(contractId: string, number: number | null, endpoints?: Endpoints): Promise<BoardReading> {
  const [overview, asked] = await Promise.all([
    readOverview(contractId, endpoints),
    number === null ? readCurrent(contractId, endpoints) : readRequest(contractId, number, endpoints),
  ]);
  if (!overview.ok) return overview;
  if (!asked.ok) return asked;
  const { request } = asked;
  if (request === null) return { ok: true, overview: overview.overview, request, offers: [] };
  const offers = await readOffers(contractId, request.number, endpoints);
  return offers.ok ? { ok: true, overview: overview.overview, request, offers: offers.offers } : offers;
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

const NO_STAGES: OnStage = () => {};
const NOT_ONE: ChangeEnd = Object.freeze({ ok: false, reason: 'invalid-value', hash: null });

/** The buyer's wallet opens the next request, once the last one is finished. */
export async function openRequest(
  contractId: string,
  wallet: string,
  title: string,
  sealingHours: number,
  openingHours: number,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  if (!isTitle(title) || !isWhole(sealingHours, 1, HOURS_MOST) || !isWhole(openingHours, 1, HOURS_MOST)) return NOT_ONE;
  return changeContract(contractId, 'open_request', [text(title), whole(sealingHours), whole(openingHours)], wallet, onStage, endpoints);
}

/**
 * The connected wallet seals its offer by its fingerprint (`fingerprintOfOffer`),
 * or replaces the one it sealed before. The price and the code stay here: keep
 * them first (`lib/sealed-offers/opening-code.ts`).
 */
export async function sealOffer(
  contractId: string,
  wallet: string,
  number: number,
  fingerprint: string,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  if (!isWhole(number, 1) || !isFingerprint(fingerprint)) return NOT_ONE;
  return changeContract(contractId, 'seal', [address(wallet), whole(number), text(fingerprint)], wallet, onStage, endpoints);
}

/**
 * The connected wallet opens its sealed offer. This sends the price and the code
 * to the network, so call it only in a request's `opening` part.
 */
export async function openOffer(
  contractId: string,
  wallet: string,
  number: number,
  price: bigint,
  code: string,
  onStage: OnStage = NO_STAGES,
  endpoints?: Endpoints,
): Promise<ChangeEnd> {
  const length = bytesIn(code);
  if (!isWhole(number, 1) || !isPrice(price) || length < CODE_LEAST_BYTES || length > CODE_MOST_BYTES) return NOT_ONE;
  const args = [address(wallet), whole(number), { type: 'i128', value: price } as const, text(code)];
  return changeContract(contractId, 'open_offer', args, wallet, onStage, endpoints);
}
