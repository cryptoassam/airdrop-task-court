// Airdrop Task Court web app.
// Talks to: the x402 funding API (same origin), MetaMask, and the TaskCourt
// Intelligent Contract on GenLayer through genlayer-js.
import { createClient } from "https://esm.sh/genlayer-js@2";
import * as glChains from "https://esm.sh/genlayer-js@2/chains";
import { TransactionStatus } from "https://esm.sh/genlayer-js@2/types";
import { wrapFetchWithPayment, x402HTTPClient } from "https://esm.sh/@x402/fetch@2";
import { x402Client } from "https://esm.sh/@x402/core@2/client";
import { ExactEvmScheme } from "https://esm.sh/@x402/evm@2/exact/client";
import { createWalletClient, custom } from "https://esm.sh/viem@2";
import { baseSepolia } from "https://esm.sh/viem@2/chains";

const $ = (id) => document.getElementById(id);
const state = { account: null, cfg: null, tasks: [], current: null };

// ---------------------------------------------------------------- helpers
function log(msg) {
  $("log").textContent = `${new Date().toLocaleTimeString()}  ${msg}\n` + $("log").textContent.slice(0, 3000);
}
function notice(msg) {
  $("notice").hidden = !msg;
  $("notice").textContent = msg || "";
}
async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    notice(e.shortMessage || e.message || String(e));
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}
const plain = (v) =>
  v instanceof Map ? Object.fromEntries([...v].map(([k, x]) => [k, plain(x)]))
  : Array.isArray(v) ? v.map(plain)
  : typeof v === "bigint" ? Number(v) : v;
const short = (h) => (h ? `${h.slice(0, 6)}…${h.slice(-4)}` : "");
const usdc = (units) => `${(Number(units) / 1e6).toLocaleString()} USDC`;

// ---------------------------------------------------------------- GenLayer
function glChain() {
  return glChains[state.cfg.chain];
}
function readClient() {
  return createClient({ chain: glChain() });
}
async function writeClient() {
  const client = createClient({ chain: glChain(), account: state.account, provider: window.ethereum });
  await client.connect(state.cfg.chain); // asks MetaMask to switch to the GenLayer network
  return client;
}
async function read(fn, args = []) {
  return plain(await readClient().readContract({ address: state.cfg.contract, functionName: fn, args, stateStatus: "accepted" }));
}
async function write(fn, args) {
  const client = await writeClient();
  const hash = await client.writeContract({ address: state.cfg.contract, functionName: fn, args, value: 0n });
  log(`GenLayer tx sent: ${hash} (${fn})`);
  await client.waitForTransactionReceipt({ hash, status: TransactionStatus?.ACCEPTED ?? "ACCEPTED", retries: 120 });
  log(`GenLayer tx accepted: ${fn}`);
  return hash;
}

// ---------------------------------------------------------------- x402 payment
async function switchToBaseSepolia() {
  const hex = "0x" + baseSepolia.id.toString(16);
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if (e.code !== 4902) throw e;
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: hex, chainName: "Base Sepolia", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://sepolia.base.org"], blockExplorerUrls: ["https://sepolia.basescan.org"] }],
    });
  }
}
async function payReward(amount) {
  await switchToBaseSepolia();
  const wallet = createWalletClient({ account: state.account, chain: baseSepolia, transport: custom(window.ethereum) });
  // x402 EVM signer = an address plus EIP-712 signing, provided by MetaMask.
  const signer = { address: state.account, signTypedData: (p) => wallet.signTypedData({ account: state.account, ...p }) };
  const client = new x402Client();
  client.register("eip155:*", new ExactEvmScheme(signer));
  const pay = wrapFetchWithPayment(fetch, client);
  log(`Paying ${amount} USDC into escrow via x402…`);
  const res = await pay(`/api/fund/${amount}`, { method: "POST" });
  const result = await new x402HTTPClient(client).processResponse(res);
  if (result.paymentStatus !== "settled") throw new Error("x402 payment was not settled");
  const tx = result.header?.transaction || result.header?.txHash;
  if (tx) return tx;
  // Fallback: the API also records settled payments by payer.
  const list = await (await fetch(`/api/payments/${state.account}`)).json();
  if (!list[0]?.transaction) throw new Error("Payment settled but no transaction hash returned");
  return list[0].transaction;
}

// ---------------------------------------------------------------- UI
function renderTasks() {
  const pick = $("taskPick");
  const open = state.tasks.filter((t) => t.status === "OPEN");
  pick.innerHTML = "";
  const all = [...open, ...state.tasks.filter((t) => t.status !== "OPEN")];
  if (!all.length) pick.append(new Option("No tasks yet — post one", ""));
  for (const t of all) pick.append(new Option(`${t.task_id} · ${t.status} · ${usdc(t.reward)} · ${t.title}`, t.task_id));
  if (state.current) pick.value = state.current;
  showTask();
}

function showTask() {
  const t = state.tasks.find((x) => x.task_id === $("taskPick").value);
  state.current = t?.task_id || null;
  const info = $("taskInfo");
  if (!t) { info.textContent = "Pick an open task."; return renderVerdict(null); }
  info.textContent = "";
  const b = document.createElement("b");
  b.textContent = t.title;
  info.append(b, document.createElement("br"), `Reward ${usdc(t.reward)} · ${t.status}`, document.createElement("br"), `Rule: ${t.rule}`);
  renderVerdict(t);
}

function renderVerdict(t) {
  const badge = $("badge");
  const links = $("links");
  links.textContent = "";
  if (!t || !t.verdict) {
    badge.className = "badge idle";
    badge.textContent = t ? "WAITING" : "—";
    $("vnote").textContent = t ? "Waiting for a proof." : "No task selected.";
    $("reason").textContent = "The jury's reasoning will appear here.";
    return;
  }
  const release = t.verdict === "RELEASE";
  badge.className = `badge ${release ? "ok" : "bad"}`;
  badge.textContent = t.verdict;
  const who = release ? `hunter ${short(t.hunter)}` : `project ${short(t.funder)}`;
  const stage = { JUDGED: "appeal still possible", APPEALED: "final after appeal", CANCELLED: "cancelled by project", SETTLED: "paid out" }[t.status] || t.status;
  $("vnote").textContent = `${usdc(t.reward)} → ${who} · ${stage}`;
  $("reason").textContent = t.reason;
  const add = (label, href) => {
    const a = document.createElement("a");
    a.href = href; a.target = "_blank"; a.rel = "noopener"; a.textContent = label;
    links.append(a, "  ");
  };
  if (t.proof_url) add("Proof", t.proof_url);
  add("Funding tx", `https://sepolia.basescan.org/tx/${t.funding_tx}`);
  if (t.settle_tx) add("Payout tx", `https://sepolia.basescan.org/tx/${t.settle_tx}`);
}

async function loadTasks() {
  state.tasks = await read("list_tasks");
  renderTasks();
}

// ---------------------------------------------------------------- actions
$("connect").onclick = () =>
  busy($("connect"), "Connecting…", async () => {
    if (!window.ethereum) throw new Error("Install MetaMask to use the demo.");
    const [acc] = await window.ethereum.request({ method: "eth_requestAccounts" });
    state.account = acc;
    $("connect").textContent = short(acc);
    if (!$("payout").value) $("payout").value = acc;
    notice("");
  });

function requireWallet() {
  if (!state.account) throw new Error("Connect your wallet first.");
}

$("post").onclick = () =>
  busy($("post"), "Working…", async () => {
    requireWallet();
    const id = $("taskId").value.trim();
    const title = $("title").value.trim();
    const rule = $("rule").value.trim();
    if (!id || !title || !rule) throw new Error("Fill task, rule and task ID.");
    const tx = await payReward(Number($("reward").value));
    log(`x402 payment settled on Base Sepolia: ${tx}`);
    await write("create_task", [id, title, rule, tx]);
    state.current = id;
    await loadTasks();
    $("taskId").value = `task-${Date.now().toString(36)}`;
  });

$("submit").onclick = () =>
  busy($("submit"), "Jury is checking…", async () => {
    requireWallet();
    if (!state.current) throw new Error("Pick a task.");
    await write("submit_proof", [state.current, $("proof").value.trim(), $("payout").value.trim()]);
    await loadTasks();
  });

$("appeal").onclick = () =>
  busy($("appeal"), "Second jury…", async () => {
    requireWallet();
    if (!state.current) throw new Error("Pick a task.");
    await write("appeal", [state.current, $("appealNote").value.trim()]);
    await loadTasks();
  });

$("refresh").onclick = () => busy($("refresh"), "…", loadTasks);
$("taskPick").onchange = showTask;

// ---------------------------------------------------------------- boot
(async () => {
  try {
    state.cfg = await (await fetch("/api/config")).json();
    for (const t of state.cfg.tiers) $("reward").append(new Option(`${t} USDC`, String(t)));
    $("reward").value = "1";
    $("taskId").value = `task-${Date.now().toString(36)}`;
    if (!state.cfg.contract) return notice("Server has no GENLAYER_CONTRACT set yet.");
    await loadTasks();
  } catch (e) {
    notice(`Could not load the court: ${e.message}`);
  }
})();
