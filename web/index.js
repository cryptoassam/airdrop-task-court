// Airdrop Task Court API
// - x402-protected funding routes: POST /api/fund/:usdc  (pays reward into escrow)
// - GET /api/config, GET /api/payments/:payer
// - serves the web app from ../web
import express from "express";
import cors from "cors";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { config, REWARD_TIERS, BASE_SEPOLIA_CAIP2 } from "./config.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const escrow = config.escrow();

const facilitator = new HTTPFacilitatorClient({ url: config.facilitatorUrl });
const resourceServer = new x402ResourceServer(facilitator).register(
  BASE_SEPOLIA_CAIP2,
  new ExactEvmScheme(),
);

// Settled payments, newest first. The tx hash is what the GenLayer contract
// later verifies on-chain, so this list is only a convenience for clients.
const payments = [];
resourceServer.onAfterSettle(async (ctx) => {
  if (ctx.phase === "cancel" || !ctx.result?.transaction) return;
  payments.unshift({
    transaction: ctx.result?.transaction,
    payer: String(ctx.result?.payer || "").toLowerCase(),
    amount: ctx.requirements?.amount,
    at: new Date().toISOString(),
  });
  payments.length = Math.min(payments.length, 500);
  console.log("x402 payment settled:", payments[0]);
});

const routes = {};
for (const usdc of REWARD_TIERS) {
  routes[`POST /api/fund/${usdc}`] = {
    accepts: [{ scheme: "exact", price: `$${usdc}`, network: BASE_SEPOLIA_CAIP2, payTo: escrow }],
    description: `Fund an Airdrop Task Court task with ${usdc} USDC (held in escrow until the GenLayer jury rules)`,
    mimeType: "application/json",
  };
}

const app = express();
app.use(cors({ exposedHeaders: ["PAYMENT-RESPONSE", "X-PAYMENT-RESPONSE"] }));
app.use(express.json());

app.get("/api/config", (_req, res) => {
  res.json({
    contract: process.env.GENLAYER_CONTRACT || null,
    chain: config.chainName,
    escrow,
    network: BASE_SEPOLIA_CAIP2,
    tiers: REWARD_TIERS,
  });
});

app.get("/api/payments/:payer", (req, res) => {
  const payer = req.params.payer.toLowerCase();
  res.json(payments.filter((p) => p.payer === payer).slice(0, 10));
});

app.use(paymentMiddleware(routes, resourceServer));

for (const usdc of REWARD_TIERS) {
  app.post(`/api/fund/${usdc}`, (_req, res) => {
    res.json({ ok: true, escrow, reward_usdc: usdc, next: "call create_task on the TaskCourt contract with the settlement tx hash" });
  });
}

// Contract source for the one-click deploy page (web/deploy.html)
app.get("/contract.py", (_req, res) => {
  res.type("text/plain").sendFile(path.join(here, "..", "..", "contracts", "task_court.py"));
});

app.use(express.static(path.join(here, "..", "..", "web")));

app.listen(config.port, () => {
  console.log(`Airdrop Task Court API on http://localhost:${config.port}`);
  console.log(`Escrow (Base Sepolia): ${escrow}`);
});
