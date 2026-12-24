extern crate std;

use std::{format, string::String as Text, vec, vec::Vec as List};

use super::*;
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, AuthorizedFunction, AuthorizedInvocation,
        Deployer as _, EnvTestConfig, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    xdr::{self, WriteXdr as _},
    Bytes, Event as _, InvokeError, Symbol, TryFromVal,
};

/// The test network's own numbers on 2026-12-24.
const NOW: u64 = 1_798_100_000;
const LEDGER: u32 = 6_415_122;
const XLM: i128 = 10_000_000;
const SEALING_HOURS: u32 = 48;
const OPENING_HOURS: u32 = 24;
const SEALING_ENDS: u64 = NOW + SEALING_HOURS as u64 * HOUR;
const OPENING_ENDS: u64 = SEALING_ENDS + OPENING_HOURS as u64 * HOUR;
const CODE: &str = "ABCDEFGH23456789ABCDEFGH";
const OTHER_CODE: &str = "ZYXWVTSR98765432ZYXWVTSR";

/// A test environment with the test network's clock and lives, that writes no snapshot files.
fn new_env() -> Env {
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.ledger().with_mut(|ledger| {
        ledger.timestamp = NOW;
        ledger.sequence_number = LEDGER;
        ledger.max_entry_ttl = 180 * DAY;
        ledger.min_persistent_entry_ttl = 7 * DAY;
        ledger.min_temp_entry_ttl = DAY;
    });
    e
}

struct Desk {
    e: Env,
    tender: TenderClient<'static>,
    owner: Address,
}

/// A published contract, then every signature mocked. The contract is registered
/// first: a constructor that asked for a signature fails here, as at publish.
fn empty_desk() -> Desk {
    let e = new_env();
    let owner = Address::generate(&e);
    let id = e.register(Tender, TenderArgs::__constructor(&owner));
    e.mock_all_auths();
    Desk {
        tender: TenderClient::new(&e, &id),
        e,
        owner,
    }
}

/// The same, with request 1 open.
fn desk() -> Desk {
    let desk = empty_desk();
    assert_eq!(desk.ask(), Ok(1));
    desk
}

/// Why a call was refused.
#[derive(Debug, Eq, PartialEq)]
enum Refused {
    /// By the contract, with its own number.
    Contract(Error),
    /// By the network: somebody did not sign.
    NotSigned,
}

fn answer<T, C: core::fmt::Debug>(
    answer: Result<Result<T, C>, Result<Error, InvokeError>>,
) -> Result<T, Refused> {
    match answer {
        Ok(value) => Ok(value.unwrap()),
        Err(Ok(error)) => Err(Refused::Contract(error)),
        Err(Err(InvokeError::Abort)) => Err(Refused::NotSigned),
        Err(Err(other)) => panic!("{other:?}"),
    }
}

fn no<T>(error: Error) -> Result<T, Refused> {
    Err(Refused::Contract(error))
}

fn hex(bytes: &[u8]) -> Text {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The fingerprint of an offer, as the page works it out and sends it.
fn fingerprint(contract: &Address, bidder: &Address, number: u32, price: i128, code: &str) -> Text {
    let e = contract.env();
    let hidden = HiddenOffer {
        bidder: bidder.clone(),
        code: String::from_str(e, code),
        contract: contract.clone(),
        number,
        price,
    };
    hex(&fingerprint_of(e, hidden).to_array())
}

fn account_id(fill: u8) -> xdr::AccountId {
    let key = xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256([fill; 32]));
    xdr::AccountId(key)
}

impl Desk {
    fn wallet(&self) -> Address {
        Address::generate(&self.e)
    }
    /// A `G...` address, as a person's wallet has. `wallet` gives `C...` ones, which are written shorter.
    fn account(&self, fill: u8) -> Address {
        address(&self.e, xdr::ScAddress::Account(account_id(fill)))
    }
    fn text(&self, text: &str) -> String {
        String::from_str(&self.e, text)
    }
    fn at(&self, second: u64) {
        self.e.ledger().set_timestamp(second);
    }
    fn ask_with(&self, title: &str, sealing: u32, opening: u32) -> Result<u32, Refused> {
        answer(
            self.tender
                .try_open_request(&self.text(title), &sealing, &opening),
        )
    }
    fn ask(&self) -> Result<u32, Refused> {
        self.ask_with("Paint the club room", SEALING_HOURS, OPENING_HOURS)
    }
    fn fingerprint(&self, bidder: &Address, number: u32, price: i128, code: &str) -> Text {
        fingerprint(&self.tender.address, bidder, number, price, code)
    }
    fn seal_text(&self, bidder: &Address, number: u32, text: &str) -> Result<(), Refused> {
        answer(self.tender.try_seal(bidder, &number, &self.text(text)))
    }
    fn seal(&self, bidder: &Address, price: i128, code: &str) -> Result<(), Refused> {
        self.seal_text(bidder, 1, &self.fingerprint(bidder, 1, price, code))
    }
    fn open_in(
        &self,
        number: u32,
        bidder: &Address,
        price: i128,
        code: &str,
    ) -> Result<(), Refused> {
        answer(
            self.tender
                .try_open_offer(bidder, &number, &price, &self.text(code)),
        )
    }
    fn open(&self, bidder: &Address, price: i128, code: &str) -> Result<(), Refused> {
        self.open_in(1, bidder, price, code)
    }
    fn part(&self) -> Part {
        self.tender.current().unwrap().part
    }
    /// The best offer of request 1.
    fn best(&self) -> Option<(Address, i128)> {
        let request = self.tender.request(&1).unwrap();
        request.best_bidder.zip(request.best_price)
    }
    /// Who has an offer in request 1, in the order they were sealed.
    fn row(&self) -> List<Address> {
        self.tender
            .offers(&1)
            .iter()
            .map(|offer| offer.bidder)
            .collect()
    }
    /// Everything a refused call must leave as it was.
    fn everything(&self) -> (u32, Option<Request>, List<Offer>) {
        let count = self.tender.overview().request_count;
        (
            count,
            self.tender.request(&1),
            self.tender.offers(&1).iter().collect(),
        )
    }
}

// ---- The ordinary path ----

#[test]
fn a_request_from_its_first_second_to_its_best_offer() {
    let desk = empty_desk();
    assert_eq!(desk.tender.current(), None);
    assert_eq!(
        desk.tender.overview(),
        Overview {
            owner: desk.owner.clone(),
            request_count: 0,
            now: NOW
        }
    );

    assert_eq!(desk.ask(), Ok(1));
    let (ada, bora, cem) = (desk.wallet(), desk.wallet(), desk.wallet());
    let mut request = Request {
        number: 1,
        title: desk.text("Paint the club room"),
        asked_at: NOW,
        sealing_ends: SEALING_ENDS,
        opening_ends: OPENING_ENDS,
        part: Part::Sealing,
        offer_count: 0,
        opened_count: 0,
        best_bidder: None,
        best_price: None,
    };
    assert_eq!(desk.tender.current(), Some(request.clone()));

    for (bidder, price) in [(&ada, 130 * XLM), (&bora, 120 * XLM), (&cem, 90 * XLM)] {
        assert_eq!(desk.seal(bidder, price, CODE), Ok(()));
    }
    // Only the fingerprints are there to read.
    request.offer_count = 3;
    assert_eq!(desk.tender.current(), Some(request.clone()));
    for (offer, price) in desk
        .tender
        .offers(&1)
        .iter()
        .zip([130 * XLM, 120 * XLM, 90 * XLM])
    {
        assert_eq!(offer.price, 0);
        assert_eq!(
            hex(&offer.fingerprint.to_array()),
            desk.fingerprint(&offer.bidder, 1, price, CODE)
        );
    }

    desk.at(SEALING_ENDS);
    assert_eq!(desk.open(&ada, 130 * XLM, CODE), Ok(()));
    request.part = Part::Opening;
    request.opened_count = 1;
    request.best_bidder = Some(ada.clone());
    request.best_price = Some(130 * XLM);
    assert_eq!(desk.tender.current(), Some(request.clone()));
    assert_eq!(desk.open(&bora, 120 * XLM, CODE), Ok(()));

    // Cem never opens: the lowest price of all stays closed and never counts.
    desk.at(OPENING_ENDS);
    request.part = Part::Finished;
    request.opened_count = 2;
    request.best_bidder = Some(bora.clone());
    request.best_price = Some(120 * XLM);
    assert_eq!(desk.tender.current(), Some(request));
    let prices: List<_> = desk
        .tender
        .offers(&1)
        .iter()
        .map(|offer| offer.price)
        .collect();
    assert_eq!(prices, [130 * XLM, 120 * XLM, 0]);
    assert_eq!(
        desk.tender.overview(),
        Overview {
            owner: desk.owner.clone(),
            request_count: 1,
            now: OPENING_ENDS
        }
    );
}

#[test]
fn a_request_with_nothing_opened_has_no_best_offer() {
    let desk = desk();
    desk.seal(&desk.wallet(), XLM, CODE).unwrap();
    desk.at(OPENING_ENDS);
    assert_eq!(desk.best(), None);
}

// ---- The bytes that are fingerprinted ----

/// The worked example. `tests/sealed-offers.test.mjs` holds the same one.
const EXAMPLE_CONTRACT: [u8; 32] = [9; 32];
const EXAMPLE_BIDDER: [u8; 32] = [7; 32];
const EXAMPLE_NUMBER: u32 = 3;
/// 125.5 test XLM.
const EXAMPLE_PRICE: i128 = 1_255_000_000;
const EXAMPLE_CODE: &str = "K7QF9TRM2XWD4HJNB6VS8PYA";
const EXAMPLE_WRITTEN: &str = concat!(
    "000000110000000100000005",
    "0000000f000000066269646465720000",
    "000000120000000000000000",
    "0707070707070707070707070707070707070707070707070707070707070707",
    "0000000f00000004636f6465",
    "0000000e000000184b3751463954524d3258574434484a4e4236565338505941",
    "0000000f00000008636f6e7472616374",
    "0000001200000001",
    "0909090909090909090909090909090909090909090909090909090909090909",
    "0000000f000000066e756d6265720000",
    "0000000300000003",
    "0000000f000000057072696365000000",
    "0000000a0000000000000000000000004acdc7c0",
);
const EXAMPLE_FINGERPRINT: &str =
    "d13927998af2347b1435420b49a7dab91fe2023f85410eda1b4eea1d969195f6";

fn address(e: &Env, address: xdr::ScAddress) -> Address {
    Address::try_from_val(e, &xdr::ScVal::Address(address)).unwrap()
}

#[test]
fn the_shared_example_is_written_and_opened_as_in_the_app() {
    let e = new_env();
    let owner = Address::generate(&e);
    let id = address(
        &e,
        xdr::ScAddress::Contract(xdr::ContractId(xdr::Hash(EXAMPLE_CONTRACT))),
    );
    e.register_at(&id, Tender, TenderArgs::__constructor(&owner));
    e.mock_all_auths();
    let desk = Desk {
        tender: TenderClient::new(&e, &id),
        owner,
        e,
    };
    let key = xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(EXAMPLE_BIDDER));
    let ada = address(&desk.e, xdr::ScAddress::Account(xdr::AccountId(key)));

    let hidden = HiddenOffer {
        bidder: ada.clone(),
        code: desk.text(EXAMPLE_CODE),
        contract: id,
        number: EXAMPLE_NUMBER,
        price: EXAMPLE_PRICE,
    };
    let written: Bytes = hidden.to_xdr(&desk.e);
    assert_eq!(hex(&written.iter().collect::<List<u8>>()), EXAMPLE_WRITTEN);

    // The contract takes the app's own text, and opens on the app's own price and code.
    for _ in 1..EXAMPLE_NUMBER {
        desk.ask().unwrap();
        desk.at(desk.tender.current().unwrap().opening_ends);
    }
    assert_eq!(desk.ask(), Ok(EXAMPLE_NUMBER));
    assert_eq!(
        desk.seal_text(&ada, EXAMPLE_NUMBER, EXAMPLE_FINGERPRINT),
        Ok(())
    );
    desk.at(desk.tender.current().unwrap().sealing_ends);
    assert_eq!(
        desk.open_in(EXAMPLE_NUMBER, &ada, EXAMPLE_PRICE, EXAMPLE_CODE),
        Ok(())
    );
    let request = desk.tender.current().unwrap();
    assert_eq!(
        (request.best_bidder, request.best_price),
        (Some(ada), Some(EXAMPLE_PRICE))
    );
}

#[test]
fn only_the_sealed_price_and_code_open_an_offer_and_a_wrong_try_costs_nothing() {
    let desk = desk();
    let (ada, bora) = (desk.wallet(), desk.wallet());
    desk.seal(&ada, 100 * XLM, CODE).unwrap();
    desk.seal(&bora, 100 * XLM, OTHER_CODE).unwrap();
    desk.at(SEALING_ENDS);
    let before = desk.everything();
    for (price, code) in [
        (100 * XLM - 1, CODE),
        (100 * XLM + 1, CODE),
        (100 * XLM, OTHER_CODE),
        (100 * XLM, "ABCDEFGH23456789ABCDEFGJ"),
        (100 * XLM, "abcdefgh23456789abcdefgh"),
        (100 * XLM, "ABCDEFGH23456789ABCDEFGH "),
    ] {
        assert_eq!(
            desk.open(&ada, price, code),
            no(Error::DoesNotMatch),
            "{price} {code}"
        );
    }
    assert_eq!(desk.everything(), before);
    assert_eq!(desk.open(&ada, 100 * XLM, CODE), Ok(()));
    assert_eq!(desk.open(&ada, 100 * XLM, CODE), no(Error::AlreadyOpened));
}

#[test]
fn a_fingerprint_is_64_characters_of_one_spelling() {
    let desk = desk();
    let ada = desk.wallet();
    let good = "0123456789abcdef".repeat(4);
    let with = |letter: &str, at: usize| {
        let mut text = good.clone();
        text.replace_range(at..at + 1, letter);
        text
    };
    for bad in [
        Text::new(),
        good[1..].into(),
        good.clone() + "0",
        good.to_uppercase(),
        with("A", 0),
        with("F", 63),
        with("g", 0),
        with("`", 63),
        with("/", 1),
        with(":", 1),
        with(" ", 30),
    ] {
        assert_eq!(
            desk.seal_text(&ada, 1, &bad),
            no(Error::FingerprintNotValid),
            "{bad:?}"
        );
    }
    assert!(desk.row().is_empty());
    assert_eq!(desk.seal_text(&ada, 1, &good), Ok(()));
    let kept = desk.tender.offers(&1).get_unchecked(0).fingerprint;
    assert_eq!(hex(&kept.to_array()), good);
}

#[test]
fn prices_and_codes_open_exactly_up_to_their_limits() {
    let least = "A".repeat(LEAST_CODE_BYTES as usize);
    let most = "A".repeat(MOST_CODE_BYTES as usize);
    for (price, code, end) in [
        (1, CODE, Ok(())),
        (HIGHEST_PRICE, CODE, Ok(())),
        (XLM, &least, Ok(())),
        (XLM, &most, Ok(())),
        // Sealed like the others, and still never opened: the page refuses these before sealing.
        (0, CODE, no(Error::PriceOutOfRange)),
        (-1, CODE, no(Error::PriceOutOfRange)),
        (i128::MIN, CODE, no(Error::PriceOutOfRange)),
        (HIGHEST_PRICE + 1, CODE, no(Error::PriceOutOfRange)),
        (XLM, "", no(Error::CodeOutOfRange)),
        (XLM, &least[1..], no(Error::CodeOutOfRange)),
        (XLM, &(most.clone() + "A"), no(Error::CodeOutOfRange)),
    ] {
        let desk = desk();
        let ada = desk.wallet();
        desk.seal(&ada, price, code).unwrap();
        desk.at(SEALING_ENDS);
        assert_eq!(desk.open(&ada, price, code), end, "{price} {code}");
    }
}

// ---- Copying ----

#[test]
fn a_copied_fingerprint_never_opens_and_never_keeps_the_real_bidder_out() {
    let desk = desk();
    let (ada, copier) = (desk.wallet(), desk.wallet());
    let adas = desk.fingerprint(&ada, 1, 100 * XLM, CODE);
    // The copier is even first, having seen Ada's change on its way.
    assert_eq!(desk.seal_text(&copier, 1, &adas), Ok(()));
    assert_eq!(desk.seal_text(&ada, 1, &adas), Ok(()));

    desk.at(SEALING_ENDS);
    assert_eq!(desk.open(&ada, 100 * XLM, CODE), Ok(()));
    // Now Ada's price and code are public, and they still open nothing of the copier's.
    assert_eq!(desk.open(&copier, 100 * XLM, CODE), no(Error::DoesNotMatch));
    desk.at(OPENING_ENDS);
    assert_eq!(desk.best(), Some((ada, 100 * XLM)));
}

#[test]
fn a_price_read_in_the_opening_time_comes_too_late() {
    let desk = desk();
    let (ada, reader, stranger) = (desk.wallet(), desk.wallet(), desk.wallet());
    desk.seal(&ada, 100 * XLM, CODE).unwrap();
    desk.seal(&reader, 150 * XLM, OTHER_CODE).unwrap();
    desk.at(SEALING_ENDS);
    desk.open(&ada, 100 * XLM, CODE).unwrap();

    // Just below Ada's price: not as a new offer, not in place of the old one, not on opening.
    assert_eq!(
        desk.seal(&reader, 99 * XLM, OTHER_CODE),
        no(Error::SealingOver)
    );
    assert_eq!(
        desk.seal(&stranger, 99 * XLM, OTHER_CODE),
        no(Error::SealingOver)
    );
    assert_eq!(
        desk.open(&reader, 99 * XLM, OTHER_CODE),
        no(Error::DoesNotMatch)
    );
    assert_eq!(
        desk.open(&stranger, 99 * XLM, OTHER_CODE),
        no(Error::NoOfferSealed)
    );
    assert_eq!(desk.open(&reader, 150 * XLM, OTHER_CODE), Ok(()));
    assert_eq!(desk.best(), Some((ada, 100 * XLM)));
}

#[test]
fn a_sealed_offer_opens_for_no_other_request_and_no_other_contract() {
    let desk = desk();
    let ada = desk.wallet();
    let first = desk.fingerprint(&ada, 1, XLM, CODE);
    desk.at(OPENING_ENDS);
    desk.ask().unwrap();
    assert_eq!(desk.seal_text(&ada, 2, &first), Ok(()));
    desk.at(desk.tender.current().unwrap().sealing_ends);
    assert_eq!(desk.open_in(2, &ada, XLM, CODE), no(Error::DoesNotMatch));

    // The same buyer, bidder, number, price and code in a second published contract.
    desk.at(NOW);
    let id = desk
        .e
        .register(Tender, TenderArgs::__constructor(&desk.owner));
    let second = Desk {
        tender: TenderClient::new(&desk.e, &id),
        e: desk.e.clone(),
        owner: desk.owner.clone(),
    };
    second.ask().unwrap();
    assert_eq!(second.seal_text(&ada, 1, &first), Ok(()));
    second.at(SEALING_ENDS);
    assert_eq!(second.open(&ada, XLM, CODE), no(Error::DoesNotMatch));
}

// ---- The exact seconds ----

#[test]
fn every_call_sees_the_same_second_as_the_end_of_a_part() {
    // What seal, open_offer and open_request answer in each part.
    let sealing = (
        Ok(()),
        no(Error::SealingNotOver),
        no(Error::RequestStillRunning),
    );
    let opening = (
        no(Error::SealingOver),
        Ok(()),
        no(Error::RequestStillRunning),
    );
    let finished = (no(Error::SealingOver), no(Error::OpeningOver), Ok(2));
    for (second, part, answers) in [
        (NOW, Part::Sealing, &sealing),
        (SEALING_ENDS - 1, Part::Sealing, &sealing),
        (SEALING_ENDS, Part::Opening, &opening),
        (OPENING_ENDS - 1, Part::Opening, &opening),
        (OPENING_ENDS, Part::Finished, &finished),
        (OPENING_ENDS + 1, Part::Finished, &finished),
    ] {
        let desk = desk();
        let ada = desk.wallet();
        desk.seal(&ada, 100 * XLM, CODE).unwrap();
        desk.at(second);
        assert_eq!(desk.part(), part, "{second}");
        let met = (
            desk.seal(&desk.wallet(), XLM, CODE),
            desk.open(&ada, 100 * XLM, CODE),
            desk.ask(),
        );
        assert_eq!(&met, answers, "{second}");
    }
}

// ---- Places and equal prices ----

#[test]
fn of_two_equal_prices_the_one_sealed_earlier_wins_whoever_opens_first() {
    for opened_first in [0, 1] {
        let desk = desk();
        // All in one second: the order of the calls decides, not the clock.
        let bidders = [desk.wallet(), desk.wallet()];
        for bidder in &bidders {
            desk.seal(bidder, 100 * XLM, CODE).unwrap();
        }
        desk.at(SEALING_ENDS);
        for at in [opened_first, 1 - opened_first] {
            desk.open(&bidders[at], 100 * XLM, CODE).unwrap();
        }
        assert_eq!(desk.best(), Some((bidders[0].clone(), 100 * XLM)));
    }
}

#[test]
fn a_replaced_offer_takes_the_last_place_and_only_the_new_one_opens() {
    let desk = desk();
    let (ada, bora, cem) = (desk.wallet(), desk.wallet(), desk.wallet());
    for bidder in [&ada, &bora, &cem] {
        desk.seal(bidder, 100 * XLM, CODE).unwrap();
    }
    // The very same offer again: it is refused, so a second press costs Ada no place.
    assert_eq!(desk.seal(&ada, 100 * XLM, CODE), no(Error::AlreadySealed));
    assert_eq!(desk.row(), [ada.clone(), bora.clone(), cem.clone()]);
    // The same price under a new code is a new offer.
    assert_eq!(desk.seal(&ada, 100 * XLM, OTHER_CODE), Ok(()));
    assert_eq!(desk.row(), [bora.clone(), cem.clone(), ada.clone()]);

    desk.at(SEALING_ENDS);
    assert_eq!(desk.open(&ada, 100 * XLM, CODE), no(Error::DoesNotMatch));
    assert_eq!(desk.open(&ada, 100 * XLM, OTHER_CODE), Ok(()));
    assert_eq!(desk.best(), Some((ada, 100 * XLM)));
    desk.open(&cem, 100 * XLM, CODE).unwrap();
    assert_eq!(desk.best(), Some((cem, 100 * XLM)));
    desk.open(&bora, 100 * XLM, CODE).unwrap();
    assert_eq!(desk.best(), Some((bora, 100 * XLM)));
}

#[test]
fn twenty_five_wallets_seal_and_the_next_one_finds_no_place() {
    let desk = desk();
    let bidders: List<Address> = (0..MOST_OFFERS).map(|_| desk.wallet()).collect();
    for (at, bidder) in bidders.iter().enumerate() {
        assert_eq!(desk.seal(bidder, (at as i128 + 1) * XLM, CODE), Ok(()));
    }
    let late = desk.wallet();
    assert_eq!(desk.seal(&late, XLM, CODE), no(Error::NoPlaceLeft));
    assert_eq!(desk.row(), bidders);
    // A wallet that has a place can still replace its offer.
    assert_eq!(desk.seal(&bidders[0], 30 * XLM, OTHER_CODE), Ok(()));
    assert_eq!(desk.seal(&late, XLM, CODE), no(Error::NoPlaceLeft));

    desk.at(SEALING_ENDS);
    desk.open(&bidders[0], 30 * XLM, OTHER_CODE).unwrap();
    for (at, bidder) in bidders.iter().enumerate().skip(1) {
        assert_eq!(desk.open(bidder, (at as i128 + 1) * XLM, CODE), Ok(()));
    }
    let request = desk.tender.request(&1).unwrap();
    assert_eq!((request.offer_count, request.opened_count), (25, 25));
    assert_eq!(desk.best(), Some((bidders[1].clone(), 2 * XLM)));
}

/// Which records a call writes, how long each is then, and the bytes and the steps the network counts for the whole call.
fn written(
    desk: &Desk,
    fill: u8,
    call: fn(&Desk, &Address),
) -> ((List<(xdr::LedgerKey, usize)>, u32), i64) {
    let stored = || desk.e.host().get_stored_entries().unwrap();
    let before = stored();
    desk.e.host().set_source_account(account_id(fill)).unwrap();
    call(desk, &desk.account(fill));
    let used = desk.e.cost_estimate().resources();
    let length = |entry: &xdr::LedgerEntry| entry.to_xdr(xdr::Limits::none()).unwrap().len();
    let changed = stored().into_iter().filter(|now| !before.contains(now));
    let records = changed
        .map(|(key, now)| ((*key).clone(), now.map_or(0, |(entry, _)| length(&entry))))
        .collect();
    ((records, used.write_bytes), used.instructions)
}

/// The network lets a change write no more bytes than its trial run did, and take hardly more steps, and
/// the trial run comes before the person signs. So a change must need the same whatever others do meanwhile.
#[test]
fn whoever_comes_second_needs_no_more_than_the_trial_run_named() {
    type Call = fn(&Desk, &Address);
    // Each call, the wallets that sealed before its trial run, and when it is.
    let calls: [(&str, List<u8>, u64, Call); 4] = [
        ("the first seal of all", vec![], NOW, |desk, ada| {
            desk.seal(ada, 5 * XLM, CODE).unwrap();
        }),
        ("a new seal", vec![1, 2], NOW, |desk, ada| {
            desk.seal(ada, 5 * XLM, CODE).unwrap();
        }),
        (
            "a seal in place of another",
            vec![1, 9, 2],
            NOW,
            |desk, ada| {
                desk.seal(ada, 5 * XLM, CODE).unwrap();
            },
        ),
        (
            "an opening",
            (1..=25).collect(),
            SEALING_ENDS,
            |desk, ada| desk.open(ada, 9 * XLM, OTHER_CODE).unwrap(),
        ),
    ];
    for (what, first, second, call) in calls {
        let make = || {
            let desk = desk();
            for &fill in &first {
                let price = i128::from(fill) * XLM;
                desk.seal(&desk.account(fill), price, OTHER_CODE).unwrap();
            }
            desk.at(second);
            desk
        };
        let (named, steps) = written(&make(), 9, call);
        assert_eq!(named.0.len(), 1, "{what}: one record");

        // Meanwhile every other wallet seals, or seals again, or opens: 24 of the 25 places.
        let desk = make();
        for fill in (1..=25).filter(|&fill| fill != 9) {
            let (other, price) = (desk.account(fill), i128::from(fill) * XLM);
            if second == NOW {
                desk.seal(&other, price, CODE).unwrap();
            } else {
                desk.open(&other, price, OTHER_CODE).unwrap();
            }
        }
        let (needed, more) = written(&desk, 9, call);
        assert_eq!(needed, named, "{what}");
        assert!(more <= steps + 10_000, "{what}: {steps} steps, then {more}");
        assert_eq!(desk.row().len(), 25, "{what}");
    }
}

// ---- Who may call ----

fn asked_of(desk: &Desk, call: &str, args: Vec<Val>) -> AuthorizedInvocation {
    let function = (
        desk.tender.address.clone(),
        Symbol::new(&desk.e, call),
        args,
    );
    AuthorizedInvocation {
        function: AuthorizedFunction::Contract(function),
        sub_invocations: vec![],
    }
}

#[test]
fn each_change_asks_one_wallet_to_sign_exactly_that_call() {
    let desk = empty_desk();
    let e = &desk.e;
    let title = desk.text("Paint the club room");
    desk.tender.open_request(&title, &48, &24);
    let args: Vec<Val> = (&title, 48_u32, 24_u32).into_val(e);
    assert_eq!(
        e.auths(),
        vec![(desk.owner.clone(), asked_of(&desk, "open_request", args))]
    );

    let ada = desk.wallet();
    let sealed = desk.text(&desk.fingerprint(&ada, 1, XLM, CODE));
    desk.tender.seal(&ada, &1, &sealed);
    let args: Vec<Val> = (&ada, 1_u32, &sealed).into_val(e);
    assert_eq!(
        e.auths(),
        vec![(ada.clone(), asked_of(&desk, "seal", args))]
    );

    desk.at(SEALING_ENDS);
    let code = desk.text(CODE);
    desk.tender.open_offer(&ada, &1, &XLM, &code);
    let args: Vec<Val> = (&ada, 1_u32, XLM, &code).into_val(e);
    assert_eq!(
        e.auths(),
        vec![(ada.clone(), asked_of(&desk, "open_offer", args))]
    );
}

/// Only `signer` signs, and only this one call.
fn signed_by(desk: &Desk, signer: &Address, call: &str, args: Vec<Val>) {
    desk.e.mock_auths(&[MockAuth {
        address: signer,
        invoke: &MockAuthInvoke {
            contract: &desk.tender.address,
            fn_name: call,
            args,
            sub_invokes: &[],
        },
    }]);
}

#[test]
fn nobody_acts_for_another_wallet() {
    let desk = empty_desk();
    let e = &desk.e;
    let (ada, mallory) = (desk.wallet(), desk.wallet());
    let title = desk.text("Paint the club room");
    let ask: Vec<Val> = (&title, SEALING_HOURS, OPENING_HOURS).into_val(e);
    e.set_auths(&[]);
    assert_eq!(desk.ask(), Err(Refused::NotSigned));
    signed_by(&desk, &mallory, "open_request", ask.clone());
    assert_eq!(desk.ask(), Err(Refused::NotSigned));
    signed_by(&desk, &desk.owner, "open_request", ask);
    assert_eq!(desk.ask(), Ok(1));

    let sealed = desk.fingerprint(&ada, 1, XLM, CODE);
    let seal: Vec<Val> = (&ada, 1_u32, desk.text(&sealed)).into_val(e);
    let before = desk.everything();
    e.set_auths(&[]);
    assert_eq!(desk.seal_text(&ada, 1, &sealed), Err(Refused::NotSigned));
    for signer in [&mallory, &desk.owner] {
        signed_by(&desk, signer, "seal", seal.clone());
        assert_eq!(desk.seal_text(&ada, 1, &sealed), Err(Refused::NotSigned));
    }
    assert_eq!(desk.everything(), before);
    signed_by(&desk, &ada, "seal", seal);
    assert_eq!(desk.seal_text(&ada, 1, &sealed), Ok(()));

    desk.at(SEALING_ENDS);
    let open: Vec<Val> = (&ada, 1_u32, XLM, desk.text(CODE)).into_val(e);
    let before = desk.everything();
    e.set_auths(&[]);
    assert_eq!(desk.open(&ada, XLM, CODE), Err(Refused::NotSigned));
    for signer in [&mallory, &desk.owner] {
        signed_by(&desk, signer, "open_offer", open.clone());
        assert_eq!(desk.open(&ada, XLM, CODE), Err(Refused::NotSigned));
    }
    assert_eq!(desk.everything(), before);
    signed_by(&desk, &ada, "open_offer", open);
    assert_eq!(desk.open(&ada, XLM, CODE), Ok(()));
}

#[test]
fn the_buyer_makes_no_offer() {
    let desk = desk();
    assert_eq!(
        desk.seal(&desk.owner, XLM, CODE),
        no(Error::OwnerCannotOffer)
    );
    assert!(desk.row().is_empty());
}

// ---- Requests ----

#[test]
fn a_title_and_the_hours_have_limits() {
    let longest = "x".repeat(160);
    for (title, sealing, opening) in [
        ("x", 1, 1),
        (&longest, 336, 336),
        ("ş".repeat(80).as_str(), 1, 336),
    ] {
        let desk = empty_desk();
        assert_eq!(desk.ask_with(title, sealing, opening), Ok(1));
        let request = desk.tender.current().unwrap();
        assert_eq!(request.title, desk.text(title));
        assert_eq!(request.sealing_ends, NOW + u64::from(sealing) * 3_600);
        assert_eq!(
            request.opening_ends,
            NOW + u64::from(sealing + opening) * 3_600
        );
    }
    let desk = empty_desk();
    for title in ["", &"x".repeat(161), &"ş".repeat(81)] {
        assert_eq!(desk.ask_with(title, 1, 1), no(Error::TitleOutOfRange));
    }
    for (sealing, opening) in [(0, 1), (1, 0), (337, 1), (1, 337), (u32::MAX, u32::MAX)] {
        assert_eq!(
            desk.ask_with("x", sealing, opening),
            no(Error::HoursOutOfRange)
        );
    }
    assert_eq!(desk.everything(), (0, None, vec![]));
}

#[test]
fn a_new_request_waits_for_the_last_one_and_leaves_it_readable() {
    let desk = desk();
    let ada = desk.wallet();
    desk.seal(&ada, 100 * XLM, CODE).unwrap();
    let before = desk.everything();
    assert_eq!(desk.ask(), no(Error::RequestStillRunning));
    assert_eq!(desk.everything(), before);

    desk.at(SEALING_ENDS);
    desk.open(&ada, 100 * XLM, CODE).unwrap();
    desk.at(OPENING_ENDS);
    let (_, first, first_offers) = desk.everything();
    assert_eq!(desk.ask_with("Mend the roof", 1, 1), Ok(2));

    // The old request is as it was, and takes nothing more; the new one starts empty.
    assert_eq!(desk.everything(), (2, first, first_offers));
    assert_eq!(desk.seal(&desk.wallet(), XLM, CODE), no(Error::SealingOver));
    assert_eq!(desk.open(&ada, 100 * XLM, CODE), no(Error::OpeningOver));
    let second = desk.tender.current().unwrap();
    assert_eq!(
        (
            second.number,
            second.offer_count,
            second.best_bidder,
            second.best_price
        ),
        (2, 0, None, None)
    );
    assert_eq!(second.title, desk.text("Mend the roof"));
    assert_eq!(
        desk.seal_text(&ada, 2, &desk.fingerprint(&ada, 2, XLM, CODE)),
        Ok(())
    );
    assert_eq!(desk.tender.offers(&2).len(), 1);
}

#[test]
fn a_number_without_a_request_has_nothing() {
    for desk in [empty_desk(), desk()] {
        let ada = desk.wallet();
        for number in [0, 2, u32::MAX] {
            assert_eq!(desk.tender.request(&number), None);
            assert_eq!(desk.tender.offers(&number).len(), 0);
            let sealed = desk.fingerprint(&ada, number, XLM, CODE);
            assert_eq!(
                desk.seal_text(&ada, number, &sealed),
                no(Error::NoSuchRequest)
            );
            assert_eq!(
                desk.open_in(number, &ada, XLM, CODE),
                no(Error::NoSuchRequest)
            );
        }
    }
}

// ---- Any order of calls ----

/// Many made-up orders of calls beside a separate count kept in plain Rust.
#[test]
fn no_order_of_calls_moves_a_place_or_brings_another_best_offer() {
    let mut sealed_again = 0;
    let mut equal_best = 0;
    for seed in 1..=12_u64 {
        let mut state = seed;
        // A small fixed generator: the same orders on every run.
        let mut pick = |most: u64| {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (state >> 33) % most
        };
        let desk = desk();
        let wallets: List<Address> = (0..5).map(|_| desk.wallet()).collect();
        // (wallet, price, code, opened), in the order they were sealed.
        let mut row: List<(usize, i128, &str, bool)> = vec![];
        for step in 0..60_u64 {
            // Two thirds of the steps are in the sealing, and the rest in the opening.
            desk.at(NOW + step * (OPENING_ENDS - NOW) / 60);
            let sealing = step < 40;
            let who = pick(5) as usize;
            let price = (pick(3) as i128 + 1) * XLM;
            let code = [CODE, OTHER_CODE][pick(2) as usize];
            let at = row.iter().position(|offer| offer.0 == who);
            if pick(2) == 0 {
                let same = at.is_some_and(|at| (row[at].1, row[at].2) == (price, code));
                let expected = match (sealing, same) {
                    (false, _) => no(Error::SealingOver),
                    (true, true) => no(Error::AlreadySealed),
                    (true, false) => Ok(()),
                };
                if expected.is_ok() {
                    if let Some(at) = at {
                        row.remove(at);
                        sealed_again += 1;
                    }
                    row.push((who, price, code, false));
                }
                assert_eq!(desk.seal(&wallets[who], price, code), expected);
            } else {
                // Half of the tries are with the right price and code.
                let (price, code) = match at {
                    Some(at) if pick(2) == 0 => (row[at].1, row[at].2),
                    _ => (price, code),
                };
                let expected = match (sealing, at) {
                    (true, _) => no(Error::SealingNotOver),
                    (false, None) => no(Error::NoOfferSealed),
                    (false, Some(at)) if row[at].3 => no(Error::AlreadyOpened),
                    (false, Some(at)) if (row[at].1, row[at].2) != (price, code) => {
                        no(Error::DoesNotMatch)
                    }
                    (false, Some(at)) => {
                        row[at].3 = true;
                        Ok(())
                    }
                };
                assert_eq!(desk.open(&wallets[who], price, code), expected);
            }
            let offers: List<_> = desk
                .tender
                .offers(&1)
                .iter()
                .map(|offer| (offer.bidder, offer.price))
                .collect();
            let counted: List<_> = row
                .iter()
                .map(|(who, price, _, opened)| {
                    (wallets[*who].clone(), if *opened { *price } else { 0 })
                })
                .collect();
            assert_eq!(offers, counted);
            // The first of the lowest: `min_by_key` keeps the first of equal ones.
            let best = row
                .iter()
                .filter(|offer| offer.3)
                .min_by_key(|offer| offer.1);
            assert_eq!(
                desk.best(),
                best.map(|(who, price, ..)| (wallets[*who].clone(), *price))
            );
        }
        let lowest = row
            .iter()
            .filter(|offer| offer.3)
            .map(|offer| offer.1)
            .min();
        equal_best += usize::from(
            row.iter()
                .filter(|offer| offer.3 && Some(offer.1) == lowest)
                .count()
                > 1,
        );
    }
    // The orders really met the hard cases.
    assert!(
        sealed_again > 20 && equal_best > 2,
        "{sealed_again} {equal_best}"
    );
}

// ---- What others can follow ----

#[test]
fn each_change_is_told_to_those_who_follow_the_contract() {
    let desk = empty_desk();
    let (e, id) = (&desk.e, &desk.tender.address);
    let told = || e.events().all().filter_by_contract(id).events().to_vec();
    let title = desk.text("Paint the club room");
    desk.ask().unwrap();
    let request = RequestOpened {
        number: 1,
        title,
        sealing_ends: SEALING_ENDS,
        opening_ends: OPENING_ENDS,
    };
    assert_eq!(told(), [request.to_xdr(e, id)]);

    let ada = desk.wallet();
    let sealed = desk.text(&desk.fingerprint(&ada, 1, XLM, CODE));
    desk.tender.seal(&ada, &1, &sealed);
    let fingerprint = read_fingerprint(e, &sealed).unwrap();
    assert_eq!(
        told(),
        [OfferSealed {
            number: 1,
            bidder: ada.clone(),
            fingerprint
        }
        .to_xdr(e, id)]
    );

    desk.at(SEALING_ENDS);
    desk.open(&ada, XLM, CODE).unwrap();
    assert_eq!(
        told(),
        [OfferOpened {
            number: 1,
            bidder: ada,
            price: XLM
        }
        .to_xdr(e, id)]
    );
}

// ---- Its life ----

#[test]
fn no_call_pays_for_weeks_of_the_contracts_life() {
    let desk = empty_desk();
    let life = || {
        desk.e
            .deployer()
            .get_contract_instance_ttl(&desk.tender.address)
    };
    // The publish gave it two weeks, and a call right after it adds no life.
    assert_eq!(life(), PUBLISH_KEEP);
    desk.ask().unwrap();
    assert_eq!(life(), PUBLISH_KEEP);
    // A ledger more than six days left: still nothing added.
    let six_left = LEDGER + PUBLISH_KEEP - CONTRACT_TOP_UP_BELOW;
    desk.e.ledger().set_sequence_number(six_left - 1);
    desk.seal(&desk.wallet(), XLM, CODE).unwrap();
    assert_eq!(life(), CONTRACT_TOP_UP_BELOW + 1);
    // Six days left: back to seven, and no more.
    desk.e.ledger().set_sequence_number(six_left);
    desk.seal(&desk.wallet(), XLM, CODE).unwrap();
    assert_eq!(life(), CONTRACT_KEEP);
}

#[test]
fn a_record_lives_thirty_days_from_its_last_change_which_is_longer_than_any_request() {
    let desk = desk();
    let ada = desk.wallet();
    let life = |name: DataKey| {
        desk.e.as_contract(&desk.tender.address, || {
            desk.e.storage().persistent().get_ttl(&name)
        })
    };
    assert_eq!(life(DataKey::TenderAsked(1)), RECORD_KEEP);
    // The buyer's own call makes the row and pays for its thirty days, before anyone has sealed.
    assert_eq!(life(DataKey::TenderOffers(1)), RECORD_KEEP);
    desk.e.ledger().set_sequence_number(LEDGER + DAY - 1);
    desk.seal(&ada, XLM, OTHER_CODE).unwrap();
    assert_eq!(life(DataKey::TenderOffers(1)), RECORD_TOP_UP_BELOW + 1);
    desk.e.ledger().set_sequence_number(LEDGER + DAY);
    desk.seal(&ada, XLM, CODE).unwrap();
    assert_eq!(life(DataKey::TenderOffers(1)), RECORD_KEEP);
    assert!(u64::from(RECORD_KEEP) * 5 > 2 * u64::from(MOST_HOURS) * HOUR);
}
