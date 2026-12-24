//! Sealed offers: a buyer asks for prices, and nobody sees one before all are in.
//!
//! A request has two parts, one after the other:
//!  - sealing: a bidder sends only the fingerprint of a hidden offer. A
//!    fingerprint tells nothing about the price in it, and the price cannot be
//!    changed without changing the fingerprint;
//!  - opening: the bidder sends the price and the opening code. The contract
//!    works out the fingerprint again and takes the price only when it is the
//!    very one that was sealed.
//!
//! The lowest opened price is the best one; of two equal prices, the one sealed
//! earlier. An offer that is never opened never counts.
//!
//! What keeps a price hidden is the opening code. Prices are easy to guess: with
//! no code, anyone could try them all against the fingerprint. The contract never
//! sees the code before the opening, so whoever makes it must make it random.
//!
//! No money moves here, and the buyer still decides with whom to work. Prices are
//! whole numbers of the test money's smallest unit (10,000,000 of them make one
//! test XLM). Times are the network's own clock, in seconds.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr, Address,
    BytesN, Env, IntoVal, String, Val, Vec,
};
use stellar_access::ownable;
use stellar_macros::only_owner;

#[cfg(test)]
mod test;

/// The longest title of a request, in bytes.
pub const MOST_TITLE_BYTES: u32 = 160;
/// The longest sealing and the longest opening, in hours: 14 days each.
pub const MOST_HOURS: u32 = 336;
/// The most wallets that can seal an offer for one request.
pub const MOST_OFFERS: u32 = 25;
/// The highest price: 1,000,000,000 test XLM. The lowest is the smallest unit.
pub const HIGHEST_PRICE: i128 = 1_000_000_000 * 10_000_000;
/// The shortest opening code, in bytes: 24 random letters and digits out of 32 hold 120 random bits.
pub const LEAST_CODE_BYTES: u32 = 24;
/// The longest one.
pub const MOST_CODE_BYTES: u32 = 64;

const HOUR: u64 = 60 * 60;
/// One day of ledgers: one closes about every five seconds.
const DAY: u32 = 17_280;
/// The life the constructor gives the contract, which the publish pays once.
const PUBLISH_KEEP: u32 = 14 * DAY;
/// A call tops the contract up only when this much or less is left...
const CONTRACT_TOP_UP_BELOW: u32 = 6 * DAY;
/// ...and then to this, so no call pays for more than a week of its life.
const CONTRACT_KEEP: u32 = 7 * DAY;
/// The same for a record a call writes: at 29 days left or less, back to 30.
/// The longest request runs 28 days.
const RECORD_TOP_UP_BELOW: u32 = 29 * DAY;
const RECORD_KEEP: u32 = 30 * DAY;

/// The network's empty account, written in the empty places of a `Row`. Nobody has its key.
const NOBODY: &str = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/// Every refusal this contract makes, numbered from 900.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A request's title has 1 to `MOST_TITLE_BYTES` bytes.
    TitleOutOfRange = 900,
    /// Sealing and opening each last 1 to `MOST_HOURS` hours.
    HoursOutOfRange = 901,
    /// The last request is not finished, and one runs at a time.
    RequestStillRunning = 902,
    /// No request has this number.
    NoSuchRequest = 903,
    /// The buyer's own wallet cannot make an offer.
    OwnerCannotOffer = 904,
    /// Sealing has ended: no offer can be sealed or replaced.
    SealingOver = 905,
    /// The fingerprint is not 64 characters of 0 to 9 and a to f.
    FingerprintNotValid = 906,
    /// This wallet's sealed offer is this very one: it stays, with its place.
    AlreadySealed = 907,
    /// `MOST_OFFERS` other wallets have sealed an offer.
    NoPlaceLeft = 908,
    /// Sealing has not ended, so no offer can be opened yet.
    SealingNotOver = 909,
    /// The opening has ended: an offer that was not opened stays closed.
    OpeningOver = 910,
    /// This wallet sealed no offer for this request.
    NoOfferSealed = 911,
    /// This wallet's offer is open already.
    AlreadyOpened = 912,
    /// A price is above zero and at most `HIGHEST_PRICE`.
    PriceOutOfRange = 913,
    /// An opening code has `LEAST_CODE_BYTES` to `MOST_CODE_BYTES` bytes.
    CodeOutOfRange = 914,
    /// This price and code are not the ones that were sealed.
    DoesNotMatch = 915,
}

/// Which part a request is in. Each ends at the second at which the next begins.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Part {
    /// Offers can be sealed and replaced, and none can be opened.
    Sealing,
    /// Sealed offers can be opened, and none can be sealed.
    Opening,
    /// Nothing can change any more.
    Finished,
}

/// The contract at one moment, as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Overview {
    /// The buyer's wallet: only it opens a request.
    pub owner: Address,
    /// How many requests there have been: the newest one's number.
    pub request_count: u32,
    /// The network's time at this reading.
    pub now: u64,
}

/// One request, as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub number: u32,
    pub title: String,
    pub asked_at: u64,
    /// The first second of the opening: the last one to seal in is the one before.
    pub sealing_ends: u64,
    /// The first second after the opening.
    pub opening_ends: u64,
    pub part: Part,
    pub offer_count: u32,
    pub opened_count: u32,
    /// Who has the best offer opened so far, and its price: the final ones once the request is finished.
    pub best_bidder: Option<Address>,
    pub best_price: Option<i128>,
}

/// One wallet's offer, as it is kept and as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub bidder: Address,
    pub fingerprint: BytesN<32>,
    /// 0 until the bidder opens the offer. A number from the start, so an opened offer is as long as a closed one.
    pub price: i128,
}

/// What a sealed offer is the fingerprint of. The bytes are the network's own
/// writing of this record (XDR): the five names in this order, and with each
/// value its kind and, for a text, its length. So no two offers are written the
/// same way. The page writes the same record in `lib/sealed-offers/fingerprint.ts`:
/// change both together.
///
/// The bidder, the contract and the number are in it so that a copied
/// fingerprint opens for no other wallet, no other contract and no other request.
#[contracttype]
struct HiddenOffer {
    bidder: Address,
    code: String,
    contract: Address,
    number: u32,
    price: i128,
}

/// What was asked, and until when.
#[contracttype]
#[derive(Clone)]
struct Asked {
    title: String,
    asked_at: u64,
    sealing_ends: u64,
    opening_ends: u64,
}

/// A request's offers, in one record that has `MOST_OFFERS` places from the first
/// second: the offers in the order they were sealed, then the empty places.
///
/// The network lets a change write no more bytes than its trial run did, and the
/// trial run comes before the person signs. This record never gets longer, so
/// nobody's change fails because others sealed or opened while that person's
/// wallet was open.
#[contracttype]
#[derive(Clone)]
struct Row {
    /// How many of the places hold an offer.
    count: u32,
    places: Vec<Offer>,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    TenderCount,
    /// What was asked, by the request's number.
    TenderAsked(u32),
    /// A request's `Row`, by its number.
    TenderOffers(u32),
}

/// The buyer opened a request.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RequestOpened {
    #[topic]
    pub number: u32,
    pub title: String,
    pub sealing_ends: u64,
    pub opening_ends: u64,
}

/// A wallet sealed its offer, or put another in its place.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferSealed {
    #[topic]
    pub number: u32,
    #[topic]
    pub bidder: Address,
    pub fingerprint: BytesN<32>,
}

/// A wallet opened its offer, and the price was the sealed one.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OfferOpened {
    #[topic]
    pub number: u32,
    #[topic]
    pub bidder: Address,
    pub price: i128,
}

#[contract]
pub struct Tender;

#[contractimpl]
impl Tender {
    /// Runs once, when the contract is published: stores the buyer's wallet, and keeps the contract alive two weeks.
    pub fn __constructor(e: &Env, owner: Address) {
        ownable::set_owner(e, &owner);
        e.storage()
            .instance()
            .extend_ttl(PUBLISH_KEEP, PUBLISH_KEEP);
    }

    /// Owner only: opens the next request and answers its number. The last one must be finished.
    #[only_owner]
    pub fn open_request(
        e: &Env,
        title: String,
        sealing_hours: u32,
        opening_hours: u32,
    ) -> Result<u32, Error> {
        if title.is_empty() || title.len() > MOST_TITLE_BYTES {
            return Err(Error::TitleOutOfRange);
        }
        for hours in [sealing_hours, opening_hours] {
            if hours == 0 || hours > MOST_HOURS {
                return Err(Error::HoursOutOfRange);
            }
        }
        let last = request_count(e);
        if asked(e, last).is_some_and(|asked| part_of(e, &asked) != Part::Finished) {
            return Err(Error::RequestStillRunning);
        }
        let number = last + 1;
        let asked_at = e.ledger().timestamp();
        let sealing_ends = asked_at + u64::from(sealing_hours) * HOUR;
        let opening_ends = sealing_ends + u64::from(opening_hours) * HOUR;
        let request = Asked {
            title: title.clone(),
            asked_at,
            sealing_ends,
            opening_ends,
        };
        e.storage().instance().set(&DataKey::TenderCount, &number);
        keep_record(e, &DataKey::TenderAsked(number), &request);
        keep_record(e, &DataKey::TenderOffers(number), &empty_row(e));
        RequestOpened {
            number,
            title,
            sealing_ends,
            opening_ends,
        }
        .publish(e);
        keep_contract_alive(e);
        Ok(number)
    }

    /// Any wallet but the buyer's, for itself, while sealing lasts: seals an offer by its fingerprint.
    /// A wallet that seals again replaces its offer, and the new one takes the last place.
    pub fn seal(e: &Env, bidder: Address, number: u32, fingerprint: String) -> Result<(), Error> {
        bidder.require_auth();
        let asked = asked(e, number).ok_or(Error::NoSuchRequest)?;
        if part_of(e, &asked) != Part::Sealing {
            return Err(Error::SealingOver);
        }
        if ownable::get_owner(e).is_some_and(|owner| owner == bidder) {
            return Err(Error::OwnerCannotOffer);
        }
        let fingerprint = read_fingerprint(e, &fingerprint)?;
        // Another wallet's equal fingerprint is no reason to refuse: a copy never
        // opens, and refusing it would let a copier keep the real bidder out.
        let mut row = row_of(e, number).unwrap();
        let offer = Offer {
            bidder: bidder.clone(),
            fingerprint: fingerprint.clone(),
            price: 0,
        };
        if let Some(at) = place_of(&row, &bidder) {
            if row.places.get_unchecked(at).fingerprint == fingerprint {
                return Err(Error::AlreadySealed);
            }
            // The offers after it move up, and the new one stands behind them.
            row.places.remove_unchecked(at);
            row.places.insert(row.count - 1, offer);
        } else {
            if row.count == MOST_OFFERS {
                return Err(Error::NoPlaceLeft);
            }
            row.places.set(row.count, offer);
            row.count += 1;
        }
        keep_record(e, &DataKey::TenderOffers(number), &row);
        OfferSealed {
            number,
            bidder,
            fingerprint,
        }
        .publish(e);
        keep_contract_alive(e);
        Ok(())
    }

    /// The bidder only, while the opening lasts: opens its sealed offer with the price and code that were sealed.
    /// A refused try changes nothing, so a mistyped code can be tried again.
    pub fn open_offer(
        e: &Env,
        bidder: Address,
        number: u32,
        price: i128,
        opening_code: String,
    ) -> Result<(), Error> {
        bidder.require_auth();
        let asked = asked(e, number).ok_or(Error::NoSuchRequest)?;
        match part_of(e, &asked) {
            Part::Sealing => return Err(Error::SealingNotOver),
            Part::Opening => {}
            Part::Finished => return Err(Error::OpeningOver),
        }
        let mut row = row_of(e, number).unwrap();
        let at = place_of(&row, &bidder).ok_or(Error::NoOfferSealed)?;
        let mut offer = row.places.get_unchecked(at);
        if offer.price != 0 {
            return Err(Error::AlreadyOpened);
        }
        if price <= 0 || price > HIGHEST_PRICE {
            return Err(Error::PriceOutOfRange);
        }
        if opening_code.len() < LEAST_CODE_BYTES || opening_code.len() > MOST_CODE_BYTES {
            return Err(Error::CodeOutOfRange);
        }
        let hidden = HiddenOffer {
            bidder: bidder.clone(),
            code: opening_code,
            contract: e.current_contract_address(),
            number,
            price,
        };
        if fingerprint_of(e, hidden) != offer.fingerprint {
            return Err(Error::DoesNotMatch);
        }
        offer.price = price;
        row.places.set(at, offer);
        keep_record(e, &DataKey::TenderOffers(number), &row);
        OfferOpened {
            number,
            bidder,
            price,
        }
        .publish(e);
        keep_contract_alive(e);
        Ok(())
    }

    /// Anyone: the buyer's wallet, how many requests there have been, and the network's clock.
    pub fn overview(e: &Env) -> Overview {
        Overview {
            owner: ownable::get_owner(e).unwrap(),
            request_count: request_count(e),
            now: e.ledger().timestamp(),
        }
    }

    /// Anyone: the newest request, running or finished, or nothing before the first one.
    pub fn current(e: &Env) -> Option<Request> {
        Self::request(e, request_count(e))
    }

    /// Anyone: one request, also an old one, or nothing when no request has this number.
    pub fn request(e: &Env, number: u32) -> Option<Request> {
        let asked = asked(e, number)?;
        let part = part_of(e, &asked);
        let offers = offers_of(e, number);
        let mut opened_count = 0;
        let (mut best_bidder, mut best_price) = (None, None);
        for Offer { bidder, price, .. } in offers.iter() {
            if price == 0 {
                continue;
            }
            opened_count += 1;
            // Offers stand in the order they were sealed, so an equal price comes too late.
            if best_price.is_none_or(|best| price < best) {
                (best_bidder, best_price) = (Some(bidder), Some(price));
            }
        }
        Some(Request {
            number,
            title: asked.title,
            asked_at: asked.asked_at,
            sealing_ends: asked.sealing_ends,
            opening_ends: asked.opening_ends,
            part,
            offer_count: offers.len(),
            opened_count,
            best_bidder,
            best_price,
        })
    }

    /// Anyone: a request's offers, at most `MOST_OFFERS`, in the order they were sealed.
    pub fn offers(e: &Env, number: u32) -> Vec<Offer> {
        offers_of(e, number)
    }
}

/// The one place that decides which part a request is in, for every call and every reading.
fn part_of(e: &Env, asked: &Asked) -> Part {
    let now = e.ledger().timestamp();
    if now < asked.sealing_ends {
        Part::Sealing
    } else if now < asked.opening_ends {
        Part::Opening
    } else {
        Part::Finished
    }
}

fn fingerprint_of(e: &Env, hidden: HiddenOffer) -> BytesN<32> {
    e.crypto().sha256(&hidden.to_xdr(e)).to_bytes()
}

/// The 32 bytes that 64 characters of 0 to 9 and a to f write. A capital letter
/// is refused, so that one fingerprint has one spelling.
fn read_fingerprint(e: &Env, text: &String) -> Result<BytesN<32>, Error> {
    let mut letters = [0u8; 64];
    if text.len() != 64 {
        return Err(Error::FingerprintNotValid);
    }
    text.copy_into_slice(&mut letters);
    let mut bytes = [0u8; 32];
    for (at, byte) in bytes.iter_mut().enumerate() {
        *byte = hex_digit(letters[2 * at])? * 16 + hex_digit(letters[2 * at + 1])?;
    }
    Ok(BytesN::from_array(e, &bytes))
}

fn hex_digit(letter: u8) -> Result<u8, Error> {
    match letter {
        b'0'..=b'9' => Ok(letter - b'0'),
        b'a'..=b'f' => Ok(letter - b'a' + 10),
        _ => Err(Error::FingerprintNotValid),
    }
}

fn request_count(e: &Env) -> u32 {
    e.storage()
        .instance()
        .get(&DataKey::TenderCount)
        .unwrap_or(0)
}

fn asked(e: &Env, number: u32) -> Option<Asked> {
    e.storage().persistent().get(&DataKey::TenderAsked(number))
}

/// The row that `open_request` made, or nothing when no request has this number.
fn row_of(e: &Env, number: u32) -> Option<Row> {
    e.storage().persistent().get(&DataKey::TenderOffers(number))
}

fn empty_row(e: &Env) -> Row {
    let nobodys = Offer {
        bidder: Address::from_str(e, NOBODY),
        fingerprint: BytesN::from_array(e, &[0; 32]),
        price: 0,
    };
    let mut places = Vec::new(e);
    for _ in 0..MOST_OFFERS {
        places.push_back(nobodys.clone());
    }
    Row { count: 0, places }
}

fn offers_of(e: &Env, number: u32) -> Vec<Offer> {
    row_of(e, number).map_or(Vec::new(e), |row| row.places.slice(..row.count))
}

/// Where a wallet's offer stands in the row, counted from 0. The empty places are
/// looked at too, so a new seal takes the same work beside 24 offers as beside none.
fn place_of(row: &Row, bidder: &Address) -> Option<u32> {
    (0..MOST_OFFERS).find(|&at| row.places.get_unchecked(at).bidder == *bidder)
}

/// Writes a record and tops up its life.
fn keep_record<V: IntoVal<Env, Val>>(e: &Env, name: &DataKey, value: &V) {
    e.storage().persistent().set(name, value);
    e.storage()
        .persistent()
        .extend_ttl(name, RECORD_TOP_UP_BELOW, RECORD_KEEP);
}

fn keep_contract_alive(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(CONTRACT_TOP_UP_BELOW, CONTRACT_KEEP);
}
