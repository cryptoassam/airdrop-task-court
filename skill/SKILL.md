---
name: airdrop-task-court
description: Post paid community tasks (quote a tweet, write a thread, test a dApp) with the reward held in x402 escrow, and let a GenLayer jury (Internet Court) decide from live evidence whether the hunter gets paid or the project is refunded. Use when an agent wants to pay someone for a verifiable online task, or wants to get paid for one, without trusting the other side.
license: MIT
---

# Airdrop Task Court

Internet Court adjudication for paid community tasks.

- **Payment & escrow:** x402 (`exact` scheme, USDC on Base Sepolia, testnet).
- **Verification & disputes:** a GenLayer Intelligent Contract. Validators
  open the proof link themselves, judge it against the project's plain
  language rule with different LLMs, and must agree on `RELEASE` or `REFUND`.
- **Settlement:** the escrow relayer pays out, and the contract re-checks the
  payout transaction on-chain before marking the task settled.

Trust level: **Adjudicated** (escrow + independent review that can release or refund).

## Before you act

1. Report what is observable: the task, the rule, the reward, who pays.
2. Testnet only. Never ask the user for a seed phrase. Keys live in
   `server/.env` and must be testnet keys with tiny balances.
3. Never pay or submit a proof without the user's go-ahead.

## Setup (once)

```bash
cd server
cp .env.example .env      # fill GENLAYER_CONTRACT, ESCROW_ADDRESS, AGENT_PRIVATE_KEY
npm install
npm start                 # x402 funding API on :4021 (keep running)
```

## Commands

| Goal | Command |
|---|---|
| Post a task and fund it | `npm run court -- post --id launch-quote --title "Quote our launch tweet" --rule "Public quote, tags @ProjectX, 15+ original words" --reward 1` |
| Submit proof as a hunter | `npm run court -- proof --id launch-quote --url https://x.com/user/status/123 --wallet 0xYourBaseSepoliaAddress` |
| Ask for a second review | `npm run court -- appeal --id launch-quote --note "The quote copies another account"` |
| Withdraw before any proof | `npm run court -- cancel --id launch-quote` |
| Read one task | `npm run court -- status --id launch-quote` |
| List tasks | `npm run court -- list` |

Rewards are fixed tiers: 1, 5 or 10 USDC.

## Writing a good rule

The jury only sees the rule and the live evidence. Make every condition checkable from the proof page:

- Good: "Quote must be public, tag @ProjectX and contain at least 15 words of the hunter's own opinion."
- Bad: "Make a nice post." (nothing to check)

## Reading results

`status` returns `status` (`OPEN`, `JUDGED`, `APPEALED`, `CANCELLED`, `SETTLED`),
`verdict` (`RELEASE`/`REFUND`), the jury's `reason`, and the Base Sepolia
`funding_tx` / `settle_tx`. A `JUDGED` task can be appealed once; the relayer
waits `APPEAL_WINDOW_MINUTES` before paying.

## Failure paths

- Payment not settled: nothing is registered; retry.
- Proof link not public or unreachable: the GenLayer transaction fails, task stays `OPEN`; fix the link and resubmit.
- Jury cannot agree: transaction fails, task stays `OPEN`.
- Relayer pays the wrong amount or address: `record_settlement` is rejected by the contract.
