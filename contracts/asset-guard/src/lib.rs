#![no_std]
//! AssetGuard: an on-chain, time-limited attestation registry for Stellar assets.
//!
//! A lending pool, vault or wallet calls `assert_usable(asset, max_light)` before it accepts an asset.
//! The call reverts when there is no attestation, when it is older than `max_age_secs`, or when the
//! asset's light is worse than the caller allows.
//!
//! Honest limits (also in the README):
//! * The contract does NOT compute the light. An off-chain reporter (the admin) measures it from Horizon
//!   and Soroban oracles and writes it here. Trust in that reporter is explicit: one address, one key.
//! * Classic issuer flags (AUTH_REQUIRED, AUTH_REVOCABLE, CLAWBACK) are not readable from a contract,
//!   which is why they are reported rather than read.
//! * A stale attestation reverts instead of silently passing, so a dead reporter fails closed.

use soroban_sdk::{contract, contracterror, contractevent, contractimpl, contracttype, Address, Env};

/// Light values. Lower is safer.
pub const GREEN: u32 = 0;
pub const YELLOW: u32 = 1;
pub const RED: u32 = 2;

// Persistent entries live ~30 days after the last write (a ledger closes about every 5 s).
const DAY_LEDGERS: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 7 * DAY_LEDGERS;
const BUMP_TO: u32 = 30 * DAY_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    MaxAge,
    Att(Address),
}

/// What the reporter measured for one asset.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attestation {
    /// 0 green, 1 yellow, 2 red.
    pub light: u32,
    /// Dollars that can be sold on the public order book within 2% of the best bid.
    pub depth_usd: i128,
    /// Bit 1 = issuer must approve holders, bit 2 = issuer can freeze, bit 4 = issuer can claw back.
    pub controls: u32,
    /// Whether an oracle price was found, and how old it was when measured.
    pub price_known: bool,
    pub price_age_secs: u64,
    /// Ledger timestamp of the write; freshness is judged against this.
    pub attested_at: u64,
}

/// Published on every write so indexers and UIs can follow attestations.
#[contractevent]
pub struct Attested {
    #[topic]
    pub asset: Address,
    pub light: u32,
    pub depth_usd: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    NoAttestation = 3,
    Stale = 4,
    TooRisky = 5,
    BadLight = 6,
}

#[contract]
pub struct AssetGuard;

#[contractimpl]
impl AssetGuard {
    /// One-time setup. `admin` is the reporter allowed to write attestations.
    pub fn init(env: Env, admin: Address, max_age_secs: u64) -> Result<(), Error> {
        if env.storage().instance().has(&Key::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::MaxAge, &max_age_secs);
        Ok(())
    }

    /// Write or replace the attestation for `asset` (its Stellar Asset Contract address).
    pub fn attest(
        env: Env,
        asset: Address,
        light: u32,
        depth_usd: i128,
        controls: u32,
        price_known: bool,
        price_age_secs: u64,
    ) -> Result<(), Error> {
        let admin = Self::admin(env.clone())?;
        admin.require_auth();
        if light > RED {
            return Err(Error::BadLight);
        }
        let att = Attestation {
            light,
            depth_usd,
            controls,
            price_known,
            price_age_secs,
            attested_at: env.ledger().timestamp(),
        };
        let key = Key::Att(asset.clone());
        env.storage().persistent().set(&key, &att);
        env.storage().persistent().extend_ttl(&key, BUMP_THRESHOLD, BUMP_TO);
        Attested { asset, light, depth_usd }.publish(&env);
        Ok(())
    }

    /// The raw attestation, fresh or not. `None` if the asset was never attested.
    pub fn status(env: Env, asset: Address) -> Option<Attestation> {
        env.storage().persistent().get(&Key::Att(asset))
    }

    /// True when an attestation exists and is not older than `max_age_secs`.
    pub fn is_fresh(env: Env, asset: Address) -> bool {
        match Self::status(env.clone(), asset) {
            Some(a) => Self::age_ok(&env, &a),
            None => false,
        }
    }

    /// The call other contracts make. Reverts unless the asset has a fresh attestation whose light
    /// is `max_light` or better (0 = green only, 1 = green or yellow).
    pub fn assert_usable(env: Env, asset: Address, max_light: u32) -> Result<Attestation, Error> {
        let a = Self::status(env.clone(), asset).ok_or(Error::NoAttestation)?;
        if !Self::age_ok(&env, &a) {
            return Err(Error::Stale);
        }
        if a.light > max_light {
            return Err(Error::TooRisky);
        }
        Ok(a)
    }

    pub fn max_age(env: Env) -> Result<u64, Error> {
        env.storage().instance().get(&Key::MaxAge).ok_or(Error::NotInitialized)
    }

    pub fn admin(env: Env) -> Result<Address, Error> {
        env.storage().instance().get(&Key::Admin).ok_or(Error::NotInitialized)
    }

    /// Replace the reporter (for key rotation). Needs the current admin's signature.
    pub fn set_admin(env: Env, new_admin: Address) -> Result<(), Error> {
        Self::admin(env.clone())?.require_auth();
        env.storage().instance().set(&Key::Admin, &new_admin);
        Ok(())
    }

    pub fn set_max_age(env: Env, max_age_secs: u64) -> Result<(), Error> {
        Self::admin(env.clone())?.require_auth();
        env.storage().instance().set(&Key::MaxAge, &max_age_secs);
        Ok(())
    }

    fn age_ok(env: &Env, a: &Attestation) -> bool {
        let max: u64 = env.storage().instance().get(&Key::MaxAge).unwrap_or(0);
        env.ledger().timestamp().saturating_sub(a.attested_at) <= max
    }
}

#[cfg(test)]
mod test;
