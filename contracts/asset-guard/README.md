# AssetGuard

A small Soroban contract that stores a **time-limited attestation** for each Stellar asset, so another
contract (a lending pool, a vault) can ask one question before it accepts the asset:

```rust
guard.assert_usable(&asset_sac_address, &max_light)   // 0 = green only, 1 = green or yellow
```

It reverts when the asset has no attestation, when the attestation is older than `max_age_secs`, or when the
light is worse than the caller allows. A dead reporter therefore **fails closed**: no fresh data, no pass.

## What it stores

| field | meaning |
|---|---|
| `light` | 0 green, 1 yellow, 2 red |
| `depth_usd` | dollars sellable on the public order book within 2% of the best bid |
| `controls` | bit 1 issuer must approve holders, bit 2 can freeze, bit 4 can claw back |
| `price_known`, `price_age_secs` | whether an oracle price existed, and its age when measured |
| `attested_at` | ledger timestamp of the write |

The key is the asset's Stellar Asset Contract address (`Asset(code, issuer).contractId(passphrase)`).

## Honest limits

* **The contract does not compute the light.** An off-chain reporter measures it from Horizon and the
  Soroban oracles and writes it with `attest`. Only the `admin` address can write. Trusting that one key is
  the cost of this design, and it is stated, not hidden. `scripts/attest.ts` is open source so anyone can
  re-run the same measurement and compare.
* **Why not read the flags on-chain?** We checked the 202 host functions in `soroban-env-common` 30.0.1:
  none reads classic issuer flags, trustlines or account data. So these facts can only be reported.
* The thresholds behind the light (depth below $10k is red, below $250k is yellow) are our own judgement.

## Commands

```powershell
npm run contract:test                     # 10 unit tests
npm run contract:build                    # wasm in contracts/asset-guard/target/wasm32v1-none/release
```

Deploy and attest on testnet (the reporter key lives in `.testnet-keys.json`, which is git-ignored):

```powershell
node scripts/make-reporter.ts
$env:STELLAR_ACCOUNT = "<reporter secret from .testnet-keys.json>"
stellar contract deploy --wasm contracts/asset-guard/target/wasm32v1-none/release/asset_guard.wasm --network testnet
stellar contract invoke --id <CONTRACT_ID> --network testnet -- init --admin <reporter public> --max_age_secs 3600
npm run attest
```

Put the contract id in `registry/testnet.json` as `guard_contract`.
