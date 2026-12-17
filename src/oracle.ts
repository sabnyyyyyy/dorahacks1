// Reads SEP-40 price oracles on Soroban (read-only simulation, no keys, no fees).
import { Account, Address, Contract, Keypair, Networks, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

const RPC = process.env.SOROBAN_RPC ?? "https://mainnet.sorobanrpc.com";
const server = new rpc.Server(RPC);

export const ORACLES = {
  RedStone: "CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF",
  "Reflector DEX": "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M",
  "Reflector CEX": "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
} as const;

async function call(contract: string, fn: string, args: xdr.ScVal[] = []) {
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, { fee: "100000", networkPassphrase: Networks.PUBLIC })
    .addOperation(new Contract(contract).call(fn, ...args))
    .setTimeout(30)
    .build();
  const sim: any = await server.simulateTransaction(tx);
  if (sim.error) throw new Error(String(sim.error).slice(0, 160));
  return scValToNative(sim.result.retval);
}

// The list of assets an oracle prices rarely changes; cache it for 10 minutes.
const listCache = new Map<string, { at: number; stellar: Set<string>; decimals: number }>();
async function listing(name: string, id: string) {
  const hit = listCache.get(id);
  if (hit && Date.now() - hit.at < 600_000) return hit;
  const [assets, decimals] = await Promise.all([call(id, "assets"), call(id, "decimals")]);
  const stellar = new Set<string>((assets as any[]).filter((a) => a[0] === "Stellar").map((a) => String(a[1])));
  const entry = { at: Date.now(), stellar, decimals: Number(decimals) };
  listCache.set(id, entry);
  return entry;
}

export interface Feed {
  oracle: string;
  price_usd: number;
  age_hours: number;
}
export interface OracleReading {
  listed_in: string[]; // oracles that list this asset
  feeds: Feed[]; // those that returned a price
  freshest_age_hours: number | null;
  errors: string[];
}

/** Price feeds for a classic asset, identified by its Stellar Asset Contract id (C...). */
export async function oracleFor(contractId: string | null): Promise<OracleReading> {
  const out: OracleReading = { listed_in: [], feeds: [], freshest_age_hours: null, errors: [] };
  if (!contractId) return out;
  const now = Date.now() / 1000;
  await Promise.all(
    Object.entries(ORACLES).map(async ([name, id]) => {
      try {
        const l = await listing(name, id);
        if (!l.stellar.has(contractId)) return;
        out.listed_in.push(name);
        const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(contractId).toScVal()]);
        const p: any = await call(id, "lastprice", [key]);
        if (!p || p.price === undefined) return;
        out.feeds.push({
          oracle: name,
          price_usd: Number(p.price) / 10 ** l.decimals,
          age_hours: Math.max(0, (now - Number(p.timestamp)) / 3600),
        });
      } catch (e) {
        out.errors.push(`${name}: ${(e as Error).message}`);
      }
    }),
  );
  if (out.feeds.length) out.freshest_age_hours = Math.min(...out.feeds.map((f) => f.age_hours));
  return out;
}
