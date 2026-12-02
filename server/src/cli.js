#!/usr/bin/env node
// Agent CLI: lets any AI agent (or human) use Airdrop Task Court from a terminal.
//
//   npm run court -- post   --id my-task --title "Quote our tweet" --rule "..." --reward 1
//   npm run court -- proof  --id my-task --url https://x.com/u/status/1 --wallet 0x...
//   npm run court -- appeal --id my-task --note "why the verdict is wrong"
//   npm run court -- status --id my-task
//   npm run court -- list
//
// Uses AGENT_PRIVATE_KEY (testnet) for both the x402 payment on Base Sepolia
// and the GenLayer transactions.
import { wrapFetchWithPayment, x402HTTPClient } from "@x402/fetch";
import { x402Client } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
import { config, REWARD_TIERS } from "./config.js";
import { courtClient, readCourt, writeCourt, plain } from "./court.js";

const [cmd, ...rest] = process.argv.slice(2);
const args = {};
for (let i = 0; i < rest.length; i += 2) args[rest[i].replace(/^--/, "")] = rest[i + 1];

const need = (k) => {
  if (!args[k]) throw new Error(`--${k} is required`);
  return args[k];
};
const show = (t) =>
  console.log(JSON.stringify({ ...t, reward_usdc: t.reward / 1e6 }, null, 2));

async function payReward(usdc) {
  if (!REWARD_TIERS.includes(usdc)) throw new Error(`--reward must be one of ${REWARD_TIERS.join(", ")}`);
  const signer = privateKeyToAccount(config.need("AGENT_PRIVATE_KEY"));
  const client = new x402Client();
  client.register("eip155:*", new ExactEvmScheme(signer));
  const pay = wrapFetchWithPayment(fetch, client);
  const res = await pay(`${config.courtApi}/api/fund/${usdc}`, { method: "POST" });
  const result = await new x402HTTPClient(client).processResponse(res);
  if (result.paymentStatus !== "settled") throw new Error(`x402 payment not settled: ${JSON.stringify(result.header)}`);
  const tx = result.header?.transaction || result.header?.txHash;
  if (!tx) throw new Error(`no transaction hash in payment response: ${JSON.stringify(result.header)}`);
  return tx;
}

async function main() {
  const court = courtClient(["post", "proof", "appeal", "cancel"].includes(cmd) ? config.need("AGENT_PRIVATE_KEY") : undefined);
  switch (cmd) {
    case "post": {
      const id = need("id");
      const tx = await payReward(Number(need("reward")));
      console.log(`Paid into escrow via x402: ${tx}`);
      const { hash } = await writeCourt(court, "create_task", [id, need("title"), need("rule"), tx]);
      console.log(`Task registered on GenLayer: ${hash}`);
      show(plain(await readCourt(court, "get_task", [id])));
      break;
    }
    case "proof": {
      const id = need("id");
      console.log("Sending proof to the jury (validators open the link and vote)...");
      await writeCourt(court, "submit_proof", [id, need("url"), need("wallet")]);
      show(plain(await readCourt(court, "get_task", [id])));
      break;
    }
    case "appeal": {
      const id = need("id");
      await writeCourt(court, "appeal", [id, args.note || ""]);
      show(plain(await readCourt(court, "get_task", [id])));
      break;
    }
    case "cancel": {
      const id = need("id");
      await writeCourt(court, "cancel", [id]);
      show(plain(await readCourt(court, "get_task", [id])));
      break;
    }
    case "status":
      show(plain(await readCourt(court, "get_task", [need("id")])));
      break;
    case "list":
      for (const t of plain(await readCourt(court, "list_tasks"))) {
        console.log(`${t.task_id.padEnd(20)} ${t.status.padEnd(10)} ${String(t.verdict || "-").padEnd(8)} ${t.reward / 1e6} USDC  ${t.title}`);
      }
      break;
    default:
      console.log("commands: post | proof | appeal | cancel | status | list   (see header of src/cli.js)");
  }
}

main().catch((e) => {
  console.error("Error:", e.message || e);
  process.exit(1);
});
