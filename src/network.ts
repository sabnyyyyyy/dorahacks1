// One place that knows the difference between the real network and the demo network.
// Mainnet is READ-ONLY in this app: we never build or submit a transaction there.
export type NetName = "mainnet" | "testnet";

export interface Network {
  name: NetName;
  horizon: string;
  soroban: string; // Soroban RPC
  passphrase: string;
  registryFile: string;
  oracles: boolean; // SEP-40 price feeds exist on mainnet only
  fixedXlmUsd: number | null; // testnet XLM has no market price; we state this assumption in the UI
  canBuy: boolean; // only testnet can execute
}

export const NETWORKS: Record<NetName, Network> = {
  mainnet: {
    name: "mainnet",
    horizon: process.env.HORIZON_URL ?? "https://horizon.stellar.org",
    soroban: process.env.SOROBAN_RPC ?? "https://mainnet.sorobanrpc.com",
    passphrase: "Public Global Stellar Network ; September 2015",
    registryFile: "registry/assets.json",
    oracles: true,
    fixedXlmUsd: null,
    canBuy: false,
  },
  testnet: {
    name: "testnet",
    horizon: process.env.HORIZON_TESTNET_URL ?? "https://horizon-testnet.stellar.org",
    soroban: process.env.SOROBAN_TESTNET_RPC ?? "https://soroban-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
    registryFile: "registry/testnet.json",
    oracles: false,
    fixedXlmUsd: 0.12,
    canBuy: true,
  },
};

export const netOf = (name: string | null | undefined): Network => NETWORKS[name === "testnet" ? "testnet" : "mainnet"];
