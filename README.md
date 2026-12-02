# Airdrop Task Court

**Pay for community tasks. Money moves only when the proof holds up.**

An [Internet Court](https://internetcourt.org) demo built with **GenLayer** and **x402**
for the *Internet Court: Partner Demo Lab* mission.

| Layer | What it does here |
|---|---|
| **x402** (partner) | The project pays the task reward over HTTP `402 Payment Required` (USDC, Base Sepolia). The money lands in escrow. |
| **GenLayer** | An Intelligent Contract reads the funding tx on-chain, opens the hunter's proof link, and a jury of validators running different LLMs decides `RELEASE` or `REFUND`. |
| **Internet Court** | The pattern tying it together: terms agreed up front, escrowed payment, independent adjudication, verified settlement, one appeal. |

---

## The trust problem

Crypto projects pay people every day for small tasks: quote a tweet, write a
thread, test a testnet. Today one side always has to trust the other:

- Pay first, and the hunter can post spam and walk away.
- Pay later, and the project can ghost the hunter after the work is done.
- "Proof" is a screenshot in a Google Form that anyone can fake.

Airdrop Task Court removes the trust. The reward is locked in escrow before
the work starts, and a neutral jury checks the **live** proof against the
rule the project wrote in plain words. Nobody can change the rule after the
fact, fake a screenshot, or keep the money without a reason written on-chain.

## Why GenLayer is essential (not decorative)

The verdict needs things a normal smart contract cannot do:

1. **Read the internet.** Validators fetch the proof page themselves
   (`gl.nondet.web.get` / `render`). Tweets are read through the public
   fxtwitter JSON mirror because x.com hides content from logged-out readers.
2. **Understand language.** The rule is plain English ("15+ original words,
   tags @ProjectX"). Each validator judges with its own LLM
   (`gl.nondet.exec_prompt`).
3. **Agree without a single judge.** `gl.vm.run_nondet_unsafe` makes every
   validator re-fetch the evidence and re-judge; the transaction only passes
   if they agree on the verdict.
4. **Verify money movements.** Funding and payout transactions are read from a
   public Base Sepolia explorer under `strict_eq`, so the relayer cannot fake a
   payment or pay the wrong person.

## How it works

```mermaid
sequenceDiagram
    participant P as Project
    participant API as x402 API
    participant E as Escrow wallet (Base Sepolia)
    participant C as TaskCourt (GenLayer)
    participant H as Hunter
    participant R as Relayer
    P->>API: POST /api/fund/5
    API-->>P: 402 Payment Required (5 USDC, payTo escrow)
    P->>API: retry with signed x402 payment
    API->>E: facilitator settles USDC transfer
    P->>C: create_task(id, title, rule, funding_tx)
    C->>C: validators read funding_tx on Base Sepolia
    H->>C: submit_proof(id, proof_url, payout_wallet)
    C->>C: each validator opens proof + LLM verdict, must agree
    Note over C: JUDGED: RELEASE or REFUND + reason on-chain
    opt one appeal (either side)
        H->>C: appeal(id, note)
    end
    R->>C: read finalized verdict (after appeal window)
    R->>E: transfer USDC to hunter or back to project
    R->>C: record_settlement(id, payout_tx)
    C->>C: validators verify payout on Base Sepolia, status SETTLED
```

Task lifecycle: `OPEN → JUDGED → (APPEALED) → SETTLED`, or `OPEN → CANCELLED → SETTLED` (refund).

## Repository

```
contracts/task_court.py   GenLayer Intelligent Contract (Python)
tests/                    direct tests with a local SDK mock (python -m unittest)
server/src/index.js       x402 funding API (@x402/express) + serves the web app
server/src/relayer.js     executes verdicts: pays hunter / refunds project, reports payout
server/src/cli.js         agent CLI: post | proof | appeal | cancel | status | list
web/                      demo interface (MetaMask + genlayer-js + x402 fetch)
skill/SKILL.md            Agent Skill so any AI agent can use the court
```

## Run it yourself (testnet)

You need: Node 20+, MetaMask, a little Base Sepolia ETH, Base Sepolia USDC from
the [Circle faucet](https://faucet.circle.com), and GEN testnet tokens for the
GenLayer network you deploy to.

**1. Deploy the contract**

Open [GenLayer Studio](https://studio.genlayer.com), load
`contracts/task_court.py`, and deploy it with one argument: the escrow wallet
address on Base Sepolia (use a fresh testnet wallet). Copy the contract
address.

**2. Configure and start the API**

```bash
cd server
cp .env.example .env     # set GENLAYER_CONTRACT, ESCROW_ADDRESS
npm install
npm start                # http://localhost:4021  (web app + x402 API)
```

**3. Start the relayer** (separate terminal, testnet keys only)

```bash
npm run relayer          # needs ESCROW_PRIVATE_KEY and GENLAYER_PRIVATE_KEY in .env
```

**4. Use it**

- Browser: open `http://localhost:4021`, connect MetaMask, post a task, then
  submit a proof link from another wallet.
- Agent / terminal: see [`skill/SKILL.md`](skill/SKILL.md), e.g.
  `npm run court -- post --id demo-1 --title "Quote our tweet" --rule "..." --reward 1`.

**Tests**

```bash
python -m unittest discover -s tests -v
```

The tests cover funding verification, double-spend of a payment, jury
disagreement, rendering non-tweet proofs, appeals, cancel permissions and
payout verification (wrong party, partial amount).

## Design notes and limits

- **Testnet only.** USDC on Base Sepolia, x402 public test facilitator.
- **Escrow custody.** In this demo the escrow is a wallet run by the relayer.
  The relayer cannot cheat silently (the contract rejects wrong payouts and
  the verdicts are public), but it could refuse to pay. The production path
  is an EVM escrow contract that only releases on a bridged GenLayer verdict
  (see Internet Court's `genlayer-erc7710-connector`).
- **Appeal window.** The relayer waits `APPEAL_WINDOW_MINUTES` after a verdict
  and only reads *finalized* GenLayer state, so GenLayer's own appeal window
  also applies before any money moves.
- **Evidence sources.** Tweets are read through `api.fxtwitter.com`; other proof
  pages are rendered as text. Private or deleted posts fail closed (no payout).
- **Prompt injection.** Evidence is fenced as data in the jury prompt and every
  validator judges independently, so one injected page has to fool a majority
  of different models.

## What's next

- EVM escrow contract + GenLayer → Base bridge so release/refund is enforced on-chain.
- More proof types (GitHub PRs, Galxe/Zealy quests, on-chain actions).
- Reputation for hunters and projects from settled cases (ERC-8004).

## Credits

Built by Bikash Karmakar ([@AirdropNxt](https://x.com/AirdropNxt), airdropnxt.com),
airdrop hunter since 2018. MIT licensed.
