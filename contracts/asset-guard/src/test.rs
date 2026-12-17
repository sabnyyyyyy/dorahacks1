extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};

const MAX_AGE: u64 = 3_600; // one hour

fn setup() -> (Env, AssetGuardClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(AssetGuard, ());
    let client = AssetGuardClient::new(&env, &id);
    let admin = Address::generate(&env);
    let asset = Address::generate(&env);
    client.init(&admin, &MAX_AGE);
    (env, client, admin, asset)
}

fn at(env: &Env, t: u64) {
    env.ledger().with_mut(|l| l.timestamp = t);
}

#[test]
fn green_asset_is_usable_while_fresh() {
    let (env, c, _, asset) = setup();
    at(&env, 1_000);
    c.attest(&asset, &GREEN, &900_000, &2, &true, &120);
    let a = c.assert_usable(&asset, &GREEN);
    assert_eq!(a.light, GREEN);
    assert_eq!(a.depth_usd, 900_000);
    assert_eq!(a.attested_at, 1_000);
    assert!(c.is_fresh(&asset));
}

#[test]
fn attestation_expires_and_then_reverts() {
    let (env, c, _, asset) = setup();
    at(&env, 1_000);
    c.attest(&asset, &GREEN, &900_000, &2, &true, &120);
    at(&env, 1_000 + MAX_AGE); // exactly at the limit: still fine
    assert!(c.try_assert_usable(&asset, &GREEN).is_ok());
    at(&env, 1_000 + MAX_AGE + 1); // one second later: stale
    assert!(!c.is_fresh(&asset));
    assert_eq!(c.try_assert_usable(&asset, &GREEN).err().unwrap().unwrap(), Error::Stale);
}

#[test]
fn red_asset_is_rejected_whatever_the_caller_allows_up_to_yellow() {
    let (env, c, _, asset) = setup();
    at(&env, 10);
    c.attest(&asset, &RED, &0, &1, &false, &0);
    assert_eq!(c.try_assert_usable(&asset, &YELLOW).err().unwrap().unwrap(), Error::TooRisky);
}

#[test]
fn yellow_passes_only_when_the_caller_accepts_yellow() {
    let (env, c, _, asset) = setup();
    at(&env, 10);
    c.attest(&asset, &YELLOW, &60_000, &6, &true, &30);
    assert_eq!(c.try_assert_usable(&asset, &GREEN).err().unwrap().unwrap(), Error::TooRisky);
    assert!(c.try_assert_usable(&asset, &YELLOW).is_ok());
}

#[test]
fn unknown_asset_reverts() {
    let (_, c, _, asset) = setup();
    assert!(c.status(&asset).is_none());
    assert_eq!(c.try_assert_usable(&asset, &RED).err().unwrap().unwrap(), Error::NoAttestation);
}

#[test]
fn a_new_attestation_replaces_the_old_one_and_resets_the_clock() {
    let (env, c, _, asset) = setup();
    at(&env, 100);
    c.attest(&asset, &GREEN, &900_000, &2, &true, &60);
    at(&env, 100 + MAX_AGE + 500);
    assert!(!c.is_fresh(&asset));
    c.attest(&asset, &RED, &0, &1, &true, &60); // the asset got worse; the reporter says so
    let a = c.status(&asset).unwrap();
    assert_eq!(a.light, RED);
    assert!(c.is_fresh(&asset));
}

#[test]
fn light_above_red_is_refused() {
    let (_, c, _, asset) = setup();
    assert_eq!(c.try_attest(&asset, &3, &0, &0, &false, &0).err().unwrap().unwrap(), Error::BadLight);
}

#[test]
fn only_the_admin_can_attest() {
    // No mock_all_auths here: the admin's signature is genuinely required.
    let env = Env::default();
    let id = env.register(AssetGuard, ());
    let c = AssetGuardClient::new(&env, &id);
    let admin = Address::generate(&env);
    let asset = Address::generate(&env);
    c.init(&admin, &MAX_AGE);
    assert!(c.try_attest(&asset, &GREEN, &1, &0, &false, &0).is_err());
    assert!(c.status(&asset).is_none());
}

#[test]
fn init_runs_once() {
    let (env, c, admin, _) = setup();
    let other = Address::generate(&env);
    assert_eq!(c.try_init(&other, &1).err().unwrap().unwrap(), Error::AlreadyInitialized);
    assert_eq!(c.admin(), admin);
    assert_eq!(c.max_age(), MAX_AGE);
}

#[test]
fn admin_can_rotate_key_and_change_max_age() {
    let (env, c, _, asset) = setup();
    let new_admin = Address::generate(&env);
    c.set_admin(&new_admin);
    c.set_max_age(&7_200);
    assert_eq!(c.admin(), new_admin);
    assert_eq!(c.max_age(), 7_200);
    at(&env, 5);
    c.attest(&asset, &GREEN, &1, &0, &false, &0);
    assert!(c.is_fresh(&asset));
}
