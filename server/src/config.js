import "dotenv/config";

export const USDC_BASE_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const BASE_SEPOLIA_CAIP2 = "eip155:84532";

// Fixed reward tiers. One x402 route per tier keeps pricing explicit and
// lets any x402 client discover the exact price before paying.
export const REWARD_TIERS = [1, 5, 10];

function need(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} in server/.env (see .env.example)`);
  return v;
}

export const config = {
  port: Number(process.env.PORT || 4021),
  facilitatorUrl: process.env.FACILITATOR_URL || "https://x402.org/facilitator",
  escrow: () => need("ESCROW_ADDRESS"),
  contract: () => need("GENLAYER_CONTRACT"),
  chainName: process.env.GENLAYER_CHAIN || "testnetBradbury",
  baseRpc: process.env.BASE_SEPOLIA_RPC || "https://sepolia.base.org",
  appealWindowMs: Number(process.env.APPEAL_WINDOW_MINUTES || 10) * 60_000,
  courtApi: process.env.COURT_API || "http://localhost:4021",
  need,
};
