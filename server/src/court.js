// Thin wrapper around genlayer-js for the TaskCourt contract.
import { createClient, createAccount } from "genlayer-js";
import * as chains from "genlayer-js/chains";
import { TransactionStatus } from "genlayer-js/types";
import { config } from "./config.js";

export function courtClient(privateKey) {
  const chain = chains[config.chainName];
  if (!chain) throw new Error(`Unknown GENLAYER_CHAIN "${config.chainName}"`);
  const opts = { chain };
  if (privateKey) opts.account = createAccount(privateKey);
  return createClient(opts);
}

export async function readCourt(client, functionName, args = [], stateStatus = "accepted") {
  return client.readContract({ address: config.contract(), functionName, args, stateStatus });
}

export async function writeCourt(client, functionName, args = []) {
  const hash = await client.writeContract({
    address: config.contract(),
    functionName,
    args,
    value: 0n,
  });
  const receipt = await client.waitForTransactionReceipt({
    hash,
    status: TransactionStatus.ACCEPTED,
    retries: 120,
  });
  return { hash, receipt };
}

// genlayer-js may return Maps for Python dicts; normalise to plain objects.
export function plain(v) {
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === "bigint") return Number(v);
  return v;
}
