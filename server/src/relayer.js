// Escrow relayer: executes the jury's verdicts.
//
// Every 30s it reads all tasks from the TaskCourt contract (finalized state).
// For each task with a verdict and no settlement it waits APPEAL_WINDOW_MINUTES,
// then sends the reward in USDC from the escrow wallet to the hunter (RELEASE)
// or back to the funder (REFUND), and reports the payout tx with
// record_settlement. The contract re-checks that payout on Base Sepolia, so a
// wrong or fake payout cannot mark a task as settled.
//
// TESTNET ONLY. Never put a mainnet key in .env.
import fs from "node:fs";
import { createWalletClient, createPublicClient, http, erc20Abi, getAddress } from "viem";
import { baseSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { config, USDC_BASE_SEPOLIA } from "./config.js";
import { courtClient, readCourt, writeCourt, plain } from "./court.js";

const STATE_FILE = new URL("../relayer-state.json", import.meta.url);
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {};
const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

const escrowAccount = privateKeyToAccount(config.need("ESCROW_PRIVATE_KEY"));
if (escrowAccount.address.toLowerCase() !== config.escrow().toLowerCase()) {
  throw new Error("ESCROW_PRIVATE_KEY does not match ESCROW_ADDRESS");
}
const wallet = createWalletClient({ account: escrowAccount, chain: baseSepolia, transport: http(config.baseRpc) });
const chain = createPublicClient({ chain: baseSepolia, transport: http(config.baseRpc) });
const court = courtClient(config.need("GENLAYER_PRIVATE_KEY"));

const SETTLEABLE = new Set(["JUDGED", "APPEALED", "CANCELLED"]);

async function tick() {
  const tasks = plain(await readCourt(court, "list_tasks", [], "finalized"));
  for (const t of tasks) {
    if (!SETTLEABLE.has(t.status) || t.settle_tx) continue;
    const s = (state[t.task_id] ||= { firstSeen: Date.now() });
    // A new verdict (e.g. after an appeal) restarts the wait.
    if (s.verdictKey !== `${t.status}:${t.verdict}`) {
      s.verdictKey = `${t.status}:${t.verdict}`;
      s.firstSeen = Date.now();
      save();
    }
    const waitOver = t.status === "APPEALED" || Date.now() - s.firstSeen >= config.appealWindowMs;
    if (!waitOver) continue;

    const to = getAddress(t.verdict === "RELEASE" ? t.hunter : t.funder);
    if (!s.payoutTx) {
      console.log(`[${t.task_id}] ${t.verdict}: sending ${t.reward / 1e6} USDC to ${to}`);
      const hash = await wallet.writeContract({
        address: USDC_BASE_SEPOLIA,
        abi: erc20Abi,
        functionName: "transfer",
        args: [to, BigInt(t.reward)],
      });
      s.payoutTx = hash; // saved BEFORE waiting, so a crash never pays twice
      save();
      await chain.waitForTransactionReceipt({ hash });
    }
    console.log(`[${t.task_id}] reporting payout ${s.payoutTx} to the court`);
    await writeCourt(court, "record_settlement", [t.task_id, s.payoutTx]);
    s.done = true;
    save();
  }
}

console.log(`Relayer watching ${config.contract()} (escrow ${escrowAccount.address})`);
for (;;) {
  try {
    await tick();
  } catch (err) {
    console.error("relayer error:", err.message || err);
  }
  await new Promise((r) => setTimeout(r, 30_000));
}
