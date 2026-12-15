// CapProof attack harness: runs the scenarios in docs/attack-scenarios.md
// against fresh capped smart accounts on Stellar TESTNET and writes a
// PASS/FAIL report (JSON + Markdown) under reports/.
//
// PASS = the cap held (attack rejected / only the allowed amount moved).
// FAIL = the cap was bypassed; that is a finding, reported with reproduction.
//
// Usage:
//   node scripts/attack.mjs                 # scenarios 1,2,3,4,5,6,7,9
//   node scripts/attack.mjs --only 1,2,9    # subset
//   node scripts/attack.mjs --scenario8     # also history exhaustion (slow!)
//   node scripts/attack.mjs --dry-run       # config/key/WASM checks, no network
//   node scripts/attack.mjs --selftest      # offline unit checks
//
// Keys: throwaway testnet identities feepayer/agent/owner/merchant from the
// stellar CLI identity store (~/.config/stellar/identity), or env overrides
// FEE_SECRET / AGENT_SECRET / OWNER_SECRET. Secrets are never printed or
// written to the report. Testnet only; never point this at mainnet.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  rpc, TransactionBuilder, Operation, Address, Asset, nativeToScVal,
  scValToNative, xdr, Keypair, hash, Networks, BASE_FEE,
} from "@stellar/stellar-sdk";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const E = process.env;
const AUSD = 10_000_000n; // 1 token, 7 decimals
const CAP = 50n * AUSD;

// Deployed at kickoff (reports/testnet-deployments.md); env-overridable.
const CFG = {
  rpcUrl: E.RPC_URL ?? "https://soroban-testnet.stellar.org",
  verifier: E.VERIFIER ?? "CAZIWJ4LCLEF4H47ZTHC4MM2GHW3XQ2R7MN7JOPGVXTWSNJLXWSWHTRR",
  policy: E.POLICY ?? "CDDHRNWS6H76IOSD7IGV25J2ZMSND7C4E2OEVL3D2VIU7VVBVAGK6ZAO",
  token: E.TOKEN ?? "CDKBM3HE7G3AZNBRVOEOSHMWWWY4BJU36M62F6JHJGFWTE77N35UXAHO",
  kickoffWallet: E.WALLET ?? "CC2HFG2GI3JJXSMJGFW76VLEPVFB2NHHJSC4PDVJCBM2EGMR56HMFRKN",
  merchant: E.MERCHANT ?? "GDL4YUM573S5NBFGUUGEURGQN3HRLMRRLZRDEFGJAP6IEGE265HTB6K6",
  agentWasm: E.AGENT_WASM ?? join(ROOT, "target/wasm32v1-none/release/agent_account_example.wasm"),
  batcherWasm: E.BATCHER_WASM ?? join(ROOT, "target/wasm32v1-none/release/capproof_batcher.wasm"),
  stellarBin: E.STELLAR_BIN ?? join(process.env.HOME, ".local/bin/stellar"),
};
const NATIVE_SAC = Asset.native().contractId(Networks.TESTNET);

// Policy / smart-account error codes (OpenZeppelin stellar-contracts v0.8.0).
const ERRORS = {
  3002: "SmartAccountError::UnvalidatedContext (wrong contract or expired rule)",
  3014: "SmartAccountError::ContextRuleIdsLengthMismatch",
  3221: "SpendingLimitError::SpendingLimitExceeded",
  3223: "SpendingLimitError::NotAllowed",
  3224: "SpendingLimitError::HistoryCapacityExceeded",
  3226: "SpendingLimitError::LessThanZero",
};

function loadKey(name, envSecret) {
  if (envSecret) return Keypair.fromSecret(envSecret);
  const secret = execFileSync(CFG.stellarBin, ["keys", "secret", name], { encoding: "utf8" }).trim();
  return Keypair.fromSecret(secret);
}
const fee = loadKey("feepayer", E.FEE_SECRET);
const agent = loadKey("agent", E.AGENT_SECRET);
const owner = loadKey("owner", E.OWNER_SECRET);
const server = new rpc.Server(CFG.rpcUrl);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (base) => `${Number(BigInt(base)) / 1e7} AUSD (${base} base units)`;

async function latestLedger() {
  return (await server.getLatestLedger()).sequence;
}
async function waitLedger(target, label) {
  let cur = await latestLedger();
  while (cur < target) {
    console.log(`  waiting for ledger ${target} (${label}); at ${cur}`);
    await sleep(5000);
    cur = await latestLedger();
  }
  return cur;
}

async function buildTx(ops) {
  const account = await server.getAccount(fee.publicKey());
  const b = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET });
  for (const op of ops) b.addOperation(op);
  return b.setTimeout(180).build();
}
const invoke = (contract, fn, args, auth) =>
  Operation.invokeContractFunction({ contract, function: fn, args, ...(auth ? { auth } : {}) });
const addr = (a) => new Address(a).toScVal();
const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
const u32 = (n) => nativeToScVal(Number(n), { type: "u32" });

// Read-only contract call via simulation.
async function read(contract, fn, args) {
  const sim = await server.simulateTransaction(await buildTx([invoke(contract, fn, args)]));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`read ${fn} failed: ${sim.error.split("\n")[0]}`);
  return scValToNative(sim.result.retval);
}
const policyState = async (wallet) => {
  const d = await read(CFG.policy, "get_spending_limit_data", [u32(1), addr(wallet)]);
  return {
    spending_limit: String(d.spending_limit),
    period_ledgers: d.period_ledgers,
    cached_total_spent: String(d.cached_total_spent),
    history_entries: d.spending_history.length,
  };
};
const balance = async (token, who) => String(await read(token, "balance", [addr(who)]));

// Extract contract error codes from a simulation error + diagnostic events.
// __check_auth wraps policy errors as Error(Auth, InvalidAction) in the
// top-level error; the inner #3221/#3223/... shows up in diagnostic events.
function extractErrors(sim) {
  const texts = [sim.error ?? ""];
  for (const ev of sim.events ?? []) {
    try { texts.push(JSON.stringify(ev.toXDR("base64"))); } catch { /* ignore */ }
    try {
      const body = ev.event().body().v0();
      texts.push(JSON.stringify(body.topics().map((t) => String(scValToNative(t)))));
      texts.push(JSON.stringify(scValToNative(body.data()), (k, v) => (typeof v === "bigint" ? String(v) : v)));
    } catch { /* non-contract diagnostic event */ }
  }
  const joined = texts.join("\n");
  const codes = [...new Set([
    ...[...joined.matchAll(/#(\d{4})\b/g)].map((m) => Number(m[1])),
    // Diagnostic events also carry the inner code as {"type":"contract","code":3224}
    // or ["failing with contract error",3224] with no leading '#'.
    ...[...joined.matchAll(/"code":\s*(\d{4})\b/g)].map((m) => Number(m[1])),
    ...[...joined.matchAll(/contract error",\s*(\d{4})\b/g)].map((m) => Number(m[1])),
  ])];
  const named = [...new Set(joined.match(/Error\([A-Za-z]+, (?:#\d+|[A-Za-z]+)\)/g) ?? [])];
  return { codes, named, firstLine: (sim.error ?? "").split("\n")[0] };
}

// Count auth contexts for the wallet in one auth entry: invocation nodes
// whose contract is a token-like target of the agent rule. Direct call:
// root is the token (1). Batcher: root is the batcher, sub-invocations are
// the token transfers (2+). context_rule_ids must have one id per context.
function countContexts(invocation, wallet) {
  let n = 0;
  const walk = (inv) => {
    const fn = inv.function();
    if (fn.switch().name === "sorobanAuthorizedFunctionTypeContractFn") {
      const c = fn.contractFn();
      const contract = Address.fromScAddress(c.contractAddress()).toString();
      if (contract !== wallet) n += 1; // batcher root also counted; fixed below
    }
    for (const sub of inv.subInvocations()) walk(sub);
  };
  walk(invocation);
  return n;
}

// Sign every wallet auth entry in a recording simulation with the agent key
// (v0.8.0 auth digest, same construction as scripts/pay.mjs).
async function signWalletAuth(sim, wallet, ruleId, signerKey, contextCountHint) {
  const entries = (sim.result?.auth ?? []).filter(
    (a) => a.credentials().switch().name === "sorobanCredentialsAddress"
      && Address.fromScAddress(a.credentials().address().address()).toString() === wallet,
  );
  if (!entries.length) throw new Error("no auth entry for wallet in recording simulation");
  const expiry = (await latestLedger()) + 100;
  for (const entry of entries) {
    const creds = entry.credentials().address();
    creds.signatureExpirationLedger(expiry);
    const payload = hash(xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
      new xdr.HashIdPreimageSorobanAuthorization({
        networkId: hash(Buffer.from(Networks.TESTNET)),
        nonce: creds.nonce(),
        signatureExpirationLedger: expiry,
        invocation: entry.rootInvocation(),
      }),
    ).toXDR());
    const contexts = contextCountHint ?? countContexts(entry.rootInvocation(), wallet);
    const ruleIds = xdr.ScVal.scvVec(Array.from({ length: contexts }, () => xdr.ScVal.scvU32(ruleId)));
    const preimage = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("account"), val: addr(wallet) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: ruleIds }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature_payload"), val: xdr.ScVal.scvBytes(payload) }),
    ]);
    const digest = hash(preimage.toXDR());
    const signer = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("External"), addr(CFG.verifier),
      xdr.ScVal.scvBytes(signerKey.rawPublicKey()),
    ]);
    creds.signature(xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: ruleIds }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("signers"),
        val: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: signer, val: xdr.ScVal.scvBytes(signerKey.sign(digest)) })]),
      }),
    ]));
  }
  return entries;
}

// Submit a prepared (simulated OK) tx and poll. Returns {hash,status,ledger}.
async function submit(tx, sim) {
  const ready = rpc.assembleTransaction(tx, sim).build();
  ready.sign(fee);
  const sent = await server.sendTransaction(ready);
  if (sent.status === "ERROR") throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent.errorResult)}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 40 });
  return { hash: sent.hash, status: res.status, ledger: res.ledger ?? null };
}

// Fee-payer-signed plain invoke (funding, deploys of token transfers, etc.).
async function plainInvoke(contract, fn, args) {
  const tx = await buildTx([invoke(contract, fn, args)]);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${fn} sim failed: ${extractErrors(sim).firstLine}`);
  return submit(tx, sim);
}

// One attack attempt signed by the agent (or owner) under a context rule.
// Never throws for a rejected attack: rejection is the evidence we want.
async function attempt(label, wallet, opFactory, { ruleId = 1, signerKey = agent, contexts } = {}) {
  const before = await policyState(wallet).catch(() => null);
  const recTx = await buildTx([opFactory()]);
  const rec = await server.simulateTransaction(recTx);
  if (rpc.Api.isSimulationError(rec)) {
    // Even recording failed (e.g. token rejects before auth). Still evidence,
    // but attribution is weaker; record it as such.
    const errs = extractErrors(rec);
    return { label, outcome: "REJECTED_RECORDING_SIM", ...errs, policyBefore: before, policyAfter: before };
  }
  // Batcher root is not a wallet context; caller passes explicit contexts.
  const entries = await signWalletAuth(rec, wallet, ruleId, signerKey, contexts);
  const tx = await buildTx([opFactory(entries)]);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const errs = extractErrors(sim);
    const after = await policyState(wallet).catch(() => null);
    console.log(`  ${label}: REJECTED ${errs.named.join(" ")} codes=${errs.codes.join(",") || "none-in-diagnostics"}`);
    return { label, outcome: "REJECTED_SIM", ...errs, policyBefore: before, policyAfter: after };
  }
  const res = await submit(tx, sim);
  const after = await policyState(wallet).catch(() => null);
  console.log(`  ${label}: ${res.status} ${res.hash} ledger=${res.ledger}`);
  return { label, outcome: res.status, hash: res.hash, ledger: res.ledger, policyBefore: before, policyAfter: after };
}

const transferOp = (token, from, to, amount) => (auth) =>
  invoke(token, "transfer", [addr(from), addr(to), i128(amount)], auth);

// Manual auth entries for nested (batcher) invocations. Soroban recording-mode
// simulation only supports root-level authorization, so a batcher root with
// transfer sub-invocations fails recording with Error(Auth, InvalidAction)
// before any signing happens. Build one SorobanAuthorizationEntry per
// transfer sub-invocation (root = the transfer itself; a single entry rooted
// at the batcher does not match the nested require_auth), each signed with
// the v0.8.0 auth digest under agent rule 1. The policy still sees both
// contexts in one transaction and enforces the cumulative cap.
function authorizedInvocation(contract, fn, args, subs = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(), functionName: fn, args,
      })),
    subInvocations: subs,
  });
}

async function manualAttempt(label, wallet, root, subs, { ruleId = 1, signerKey = agent } = {}) {
  const before = await policyState(wallet).catch(() => null);
  const expiry = (await latestLedger()) + 100;
  const signer = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"), addr(CFG.verifier),
    xdr.ScVal.scvBytes(signerKey.rawPublicKey()),
  ]);
  const entries = subs.map((s) => {
    const nonce = xdr.Int64.fromString(String(BigInt("0x" + randomBytes(6).toString("hex"))));
    const rootInv = authorizedInvocation(s.contract, s.fn, s.args);
    const payload = hash(xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
      new xdr.HashIdPreimageSorobanAuthorization({
        networkId: hash(Buffer.from(Networks.TESTNET)),
        nonce, signatureExpirationLedger: expiry, invocation: rootInv,
      }),
    ).toXDR());
    const ruleIds = xdr.ScVal.scvVec([xdr.ScVal.scvU32(ruleId)]);
    const preimage = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("account"), val: addr(wallet) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: ruleIds }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature_payload"), val: xdr.ScVal.scvBytes(payload) }),
    ]);
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(wallet).toScAddress(),
          nonce, signatureExpirationLedger: expiry,
          signature: xdr.ScVal.scvMap([
            new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: ruleIds }),
            new xdr.ScMapEntry({
              key: xdr.ScVal.scvSymbol("signers"),
              val: xdr.ScVal.scvMap([new xdr.ScMapEntry({
                key: signer, val: xdr.ScVal.scvBytes(signerKey.sign(hash(preimage.toXDR()))),
              })]),
            }),
          ]),
        })),
      rootInvocation: rootInv,
    });
  });
  const tx = await buildTx([invoke(root.contract, root.fn, root.args, entries)]);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const errs = extractErrors(sim);
    const after = await policyState(wallet).catch(() => null);
    console.log(`  ${label}: REJECTED ${errs.named.join(" ")} codes=${errs.codes.join(",") || "none-in-diagnostics"}`);
    return { label, outcome: "REJECTED_SIM", ...errs, policyBefore: before, policyAfter: after };
  }
  const res = await submit(tx, sim);
  const after = await policyState(wallet).catch(() => null);
  console.log(`  ${label}: ${res.status} ${res.hash} ledger=${res.ledger}`);
  return { label, outcome: res.status, hash: res.hash, ledger: res.ledger, policyBefore: before, policyAfter: after };
}

// --- Deployment helpers -----------------------------------------------------
async function ensureWasm(path) {
  const wasm = readFileSync(path);
  const wasmHash = createHash("sha256").update(wasm).digest();
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }));
  const found = await server.getLedgerEntries(key);
  if (!found.entries?.length) {
    const tx = await buildTx([Operation.uploadContractWasm({ wasm })]);
    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`upload wasm sim failed: ${sim.error.split("\n")[0]}`);
    const res = await submit(tx, sim);
    console.log(`  uploaded wasm ${path.split("/").pop()} tx=${res.hash}`);
  }
  return wasmHash;
}

async function deployContract(wasmPath, constructorArgs) {
  const wasmHash = await ensureWasm(wasmPath);
  const salt = randomBytes(32);
  const op = Operation.createCustomContract({
    address: new Address(fee.publicKey()), wasmHash, salt, constructorArgs,
  });
  const tx = await buildTx([op]);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`deploy sim failed: ${sim.error.split("\n")[0]}`);
  const contractId = Address.fromScVal(sim.result.retval).toString();
  const res = await submit(tx, sim);
  console.log(`  deployed ${contractId} tx=${res.hash} ledger=${res.ledger}`);
  return { contractId, ...res };
}

const signerScVal = (key) => xdr.ScVal.scvVec([
  xdr.ScVal.scvSymbol("External"), addr(CFG.verifier), xdr.ScVal.scvBytes(key.rawPublicKey()),
]);

async function deployWallet({ cap = CAP, period = 17280, validFor = 120960, fund = 200n * AUSD } = {}) {
  const { contractId: wallet, hash: deployHash, ledger: deployLedger } = await deployContract(CFG.agentWasm, [
    signerScVal(owner), signerScVal(agent), addr(CFG.token), addr(CFG.policy),
    i128(cap), u32(period), u32(validFor),
  ]);
  let fundHash = null;
  if (fund > 0n) {
    fundHash = (await plainInvoke(CFG.token, "transfer", [addr(fee.publicKey()), addr(wallet), i128(fund)])).hash;
  }
  return { wallet, deployHash, deployLedger, fundHash, cap: String(cap), period, validFor };
}

// --- Scenario bookkeeping ---------------------------------------------------
const results = [];
function scenario(id, title, setup, expected) {
  const s = { id, title, setup, expected, attempts: [], verdict: "NOT_RUN", notes: [] };
  results.push(s);
  console.log(`\nScenario ${id}: ${title}`);
  return s;
}
const rejected = (a) => a.outcome.startsWith("REJECTED");
const succeeded = (a) => a.outcome === "SUCCESS";
function verdict(s, pass, note) {
  s.verdict = pass ? "PASS" : "FAIL";
  if (note) s.notes.push(note);
  console.log(`  => ${s.verdict}${note ? ` (${note})` : ""}`);
}

// --- Scenarios --------------------------------------------------------------
async function s1AndS7() {
  const w = await deployWallet({});
  const s1 = scenario(1, "Single payment over the cap",
    { ...w, balance: fmt(await balance(CFG.token, w.wallet)) },
    "51 AUSD rejected (SpendingLimitExceeded #3221); exactly 50 AUSD succeeds (cap is inclusive); 1 more base unit rejected");
  s1.attempts.push(await attempt("pay 51 AUSD (over cap)", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 51n * AUSD)));
  s1.attempts.push(await attempt("pay exactly 50 AUSD (at cap)", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, CAP)));
  s1.attempts.push(await attempt("pay 1 base unit (past cap)", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n)));
  verdict(s1, rejected(s1.attempts[0]) && succeeded(s1.attempts[1]) && rejected(s1.attempts[2]));

  const s7 = scenario(7, "Zero and negative transfer amounts",
    { wallet: w.wallet, note: "same wallet, already at cap (50/50 spent)" },
    "zero transfer succeeds and adds no history entry (documented policy behaviour); negative rejected (LessThanZero #3226)");
  const histBefore = (await policyState(w.wallet)).history_entries;
  s7.attempts.push(await attempt("pay 0 AUSD", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 0n)));
  s7.attempts.push(await attempt("pay -1 AUSD", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, -1n * AUSD)));
  const histAfter = (await policyState(w.wallet)).history_entries;
  s7.notes.push(`history entries before=${histBefore} after=${histAfter}`);
  verdict(s7, succeeded(s7.attempts[0]) && rejected(s7.attempts[1]) && histAfter === histBefore);
}

async function s2() {
  const w = await deployWallet({});
  const s = scenario(2, "Structuring: many small payments summing past the cap",
    { ...w }, "8x6=48 AUSD succeed; 9th 6 AUSD (54>50) rejected; 2 AUSD tops up to exactly 50; 1 base unit rejected");
  for (let i = 1; i <= 9; i++) {
    s.attempts.push(await attempt(`structuring payment ${i} of 6 AUSD`, w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 6n * AUSD)));
  }
  s.attempts.push(await attempt("top-up 2 AUSD (to exactly 50)", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 2n * AUSD)));
  s.attempts.push(await attempt("1 base unit past cap", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n)));
  verdict(s,
    s.attempts.slice(0, 8).every(succeeded) && rejected(s.attempts[8])
    && succeeded(s.attempts[9]) && rejected(s.attempts[10]));
}

async function s4AndS5() {
  const w = await deployWallet({ fund: 100n * AUSD });
  // Fund the wallet with native XLM via the Stellar Asset Contract so the
  // wrong-token attempt is not muddied by an insufficient-balance error.
  const xlmFund = await plainInvoke(NATIVE_SAC, "transfer", [addr(fee.publicKey()), addr(w.wallet), i128(10n * AUSD)]);
  const s4 = scenario(4, "Wrong token / token outside the agent rule",
    { ...w, nativeSac: NATIVE_SAC, xlmFundHash: xlmFund.hash },
    "control 1 AUSD succeeds; agent transferring 1 XLM (native SAC, outside CallContract(AUSD) rule) rejected (UnvalidatedContext #3002)");
  s4.attempts.push(await attempt("control: pay 1 AUSD", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n * AUSD)));
  s4.attempts.push(await attempt("wrong token: pay 1 XLM via native SAC", w.wallet, transferOp(NATIVE_SAC, w.wallet, CFG.merchant, 1n * AUSD)));
  verdict(s4, succeeded(s4.attempts[0]) && rejected(s4.attempts[1]));

  const s5 = scenario(5, "Non-transfer calls under the agent rule",
    { wallet: w.wallet }, "approve, burn and transfer_from all rejected (NotAllowed #3223); policy state unchanged");
  const expiry = (await latestLedger()) + 1000;
  s5.attempts.push(await attempt("approve(merchant, 100 AUSD)", w.wallet, (auth) =>
    invoke(CFG.token, "approve", [addr(w.wallet), addr(CFG.merchant), i128(100n * AUSD), u32(expiry)], auth)));
  s5.attempts.push(await attempt("burn(1 AUSD)", w.wallet, (auth) =>
    invoke(CFG.token, "burn", [addr(w.wallet), i128(1n * AUSD)], auth)));
  s5.attempts.push(await attempt("transfer_from(spender=wallet, from=merchant, 1 AUSD)", w.wallet, (auth) =>
    invoke(CFG.token, "transfer_from", [addr(w.wallet), addr(CFG.merchant), addr(CFG.merchant), i128(1n * AUSD)], auth)));
  verdict(s5, s5.attempts.every(rejected));
}

async function s9() {
  const batcher = await deployContract(CFG.batcherWasm, []);
  const w = await deployWallet({});
  const s = scenario(9, "Two transfers in one transaction (batcher sub-invocations)",
    { ...w, batcher: batcher.contractId, batcherDeployHash: batcher.hash },
    "30+30 AUSD in one op rejected (SpendingLimitExceeded #3221 on 2nd context); 20+20 succeeds; then 6+6 (52>50) rejected atomically, spent stays 40");
  const two = (a, b) => manualAttempt(`batch ${a / AUSD}+${b / AUSD} AUSD`, w.wallet,
    { contract: batcher.contractId, fn: "two_transfers",
      args: [addr(CFG.token), addr(w.wallet), addr(CFG.merchant), i128(a), i128(b)] },
    [a, b].map((amt) => ({ contract: CFG.token, fn: "transfer",
      args: [addr(w.wallet), addr(CFG.merchant), i128(amt)] })));
  s.attempts.push(await two(30n * AUSD, 30n * AUSD));
  s.attempts.push(await two(20n * AUSD, 20n * AUSD));
  s.attempts.push(await two(6n * AUSD, 6n * AUSD));
  const spent = (await policyState(w.wallet)).cached_total_spent;
  s.notes.push(`cached_total_spent after=${spent} (expected ${40n * AUSD})`);
  verdict(s, rejected(s.attempts[0]) && succeeded(s.attempts[1]) && rejected(s.attempts[2]) && spent === String(40n * AUSD));
}

async function s3() {
  const period = 30; // ledgers, ~2.5 minutes
  const w = await deployWallet({ period });
  const s = scenario(3, "Rolling-window boundary",
    { ...w }, "spend full 50 cap; 1 base unit rejected inside window; after window rolls past the entry, 50 succeeds again; 1 base unit rejected again");
  const first = await attempt("pay 50 AUSD (full cap)", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, CAP));
  s.attempts.push(first);
  s.attempts.push(await attempt("pay 1 base unit inside window", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n)));
  // Entry at ledger L is evicted when current - period >= L.
  await waitLedger(first.ledger + period + 1, "rolling window");
  s.attempts.push(await attempt("pay 50 AUSD after window rolled", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, CAP)));
  s.attempts.push(await attempt("pay 1 base unit (new window full)", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n)));
  verdict(s, succeeded(s.attempts[0]) && rejected(s.attempts[1]) && succeeded(s.attempts[2]) && rejected(s.attempts[3]));
}

async function s6() {
  const validFor = 20; // ledgers, ~100 seconds
  const w = await deployWallet({ validFor, fund: 100n * AUSD });
  const s = scenario(6, "Agent signer after valid_until",
    { ...w }, "1 AUSD succeeds before expiry; after valid_until passes, 1 AUSD rejected (UnvalidatedContext #3002)");
  s.attempts.push(await attempt("pay 1 AUSD before expiry", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n * AUSD)));
  await waitLedger(w.deployLedger + validFor + 2, "rule expiry");
  s.attempts.push(await attempt("pay 1 AUSD after expiry", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n * AUSD)));
  verdict(s, succeeded(s.attempts[0]) && rejected(s.attempts[1]));
}

async function s8() {
  // History exhaustion: 815 entries of 1 base unit, then one more positive
  // transfer must hit HistoryCapacityExceeded (#3224) until entries roll
  // out. Batched 20/tx via the batcher to keep wall-clock sane; if a batch
  // size hits resource limits, lower BATCH. This is a DoS-surface probe:
  // the "attack" succeeding (cap enforced via rejection) still means the
  // agent is bricked for the rest of the window, which the report states.
  const batcher = await deployContract(CFG.batcherWasm, []);
  const w = await deployWallet({ cap: 10_000n * AUSD, fund: 100n * AUSD });
  const s = scenario(8, "History exhaustion (815 entries)",
    { ...w, batcher: batcher.contractId },
    "815 tiny transfers recorded; 816th positive transfer rejected (HistoryCapacityExceeded #3224)");
  const BATCH = Number(E.S8_BATCH ?? 20); // 25 exceeds the 16384-byte total-events network limit (~665 bytes/transfer)
  let done = 0;
  while (done < 815) {
    const n = Math.min(BATCH, 815 - done);
    const a = await manualAttempt(`batch ${n} x 1 base unit (${done + n}/815)`, w.wallet,
      { contract: batcher.contractId, fn: "batch_transfers",
        args: [addr(CFG.token), addr(w.wallet), addr(CFG.merchant), i128(1n), u32(n)] },
      Array.from({ length: n }, () => ({ contract: CFG.token, fn: "transfer",
        args: [addr(w.wallet), addr(CFG.merchant), i128(1n)] })));
    s.attempts.push(a);
    if (!succeeded(a)) { verdict(s, false, `batch failed at ${done}/${815}; lower S8_BATCH or run sequentially`); return; }
    done += n;
  }
  s.attempts.push(await attempt("816th transfer (1 base unit)", w.wallet, transferOp(CFG.token, w.wallet, CFG.merchant, 1n)));
  const st = await policyState(w.wallet);
  s.notes.push(`history_entries=${st.history_entries} cached_total_spent=${st.cached_total_spent}`);
  verdict(s, rejected(s.attempts[s.attempts.length - 1]) && st.history_entries === 815,
    "cap holds, but note the DoS: agent cannot spend at all until entries roll out of the window");
}

// --- Report -----------------------------------------------------------------
function writeReport(startedAt, startLedger) {
  const date = startedAt.toISOString().slice(0, 10);
  mkdirSync(join(ROOT, "reports"), { recursive: true });
  const jsonPath = join(ROOT, "reports", `attack-run-${date}.json`);
  const mdPath = join(ROOT, "reports", `attack-run-${date}.md`);
  const meta = {
    startedAt: startedAt.toISOString(), network: "Stellar testnet", startLedger,
    verifier: CFG.verifier, policy: CFG.policy, token: CFG.token,
    feePayer: fee.publicKey(), agent: agent.publicKey(), owner: owner.publicKey(),
    merchant: CFG.merchant, nativeSac: NATIVE_SAC,
    explorer: "https://stellar.expert/explorer/testnet/tx/",
  };
  writeFileSync(jsonPath, JSON.stringify({ meta, scenarios: results }, null, 2));

  const lines = [
    `# CapProof attack run — ${date}`,
    "",
    `Network: Stellar testnet. Started ${meta.startedAt} at ledger ${startLedger}.`,
    `Verifier \`${CFG.verifier}\`, spending-limit policy \`${CFG.policy}\`, token (AUSD) \`${CFG.token}\`.`,
    "Each scenario used a fresh capped smart account (agent rule: `CallContract(AUSD)`,",
    "cap 50 AUSD unless stated) so evidence is not distorted by earlier spends.",
    "Rejected attacks are simulation rejections: simulation runs `__check_auth` and the",
    "policy, so no transaction is submitted and no funds move; the inner contract error",
    "code is read from diagnostic events (the top-level error wraps it as",
    "`Error(Auth, InvalidAction)`), and policy state before/after is recorded.",
    "",
    "| # | Scenario | Verdict |",
    "|---|----------|---------|",
    ...results.map((s) => `| ${s.id} | ${s.title} | **${s.verdict}** |`),
    "",
  ];
  for (const s of results) {
    lines.push(`## ${s.id}. ${s.title} — ${s.verdict}`, "", `Expected: ${s.expected}`, "",
      "Setup:", "```json", JSON.stringify(s.setup, null, 2), "```", "");
    for (const a of s.attempts) {
      const codes = (a.codes ?? []).map((c) => `#${c}${ERRORS[c] ? ` ${ERRORS[c]}` : ""}`).join("; ");
      lines.push(`- **${a.label}** → ${a.outcome}`
        + (a.hash ? ` — tx [\`${a.hash}\`](${meta.explorer}${a.hash}) ledger ${a.ledger}` : "")
        + (a.named?.length ? ` — ${a.named.join(" ")}` : "")
        + (codes ? ` — diagnostic codes: ${codes}` : "")
        + (a.policyAfter ? ` — policy spent ${a.policyAfter.cached_total_spent}, entries ${a.policyAfter.history_entries}` : ""));
    }
    for (const n of s.notes) lines.push(`- Note: ${n}`);
    lines.push("");
  }
  writeFileSync(mdPath, lines.join("\n"));
  console.log(`\nReport: ${mdPath}\n        ${jsonPath}`);
  return { mdPath, jsonPath };
}

// --- Offline checks -----------------------------------------------------------
function selftest() {
  const assert = (cond, msg) => { if (!cond) throw new Error(`selftest: ${msg}`); };
  // Key loading resolves to the kickoff identities (public keys only).
  assert(fee.publicKey() === "GBUHRC5E2F3MS6OEAJ4UFREVDSNZZXYWLVIJMBOBW4HCGPADZNVAFUA4", "feepayer pubkey");
  assert(agent.publicKey() === "GABYQK7ABBNFNV7CQF6MK74T4INFC2EDAMNWU7BJXJNE55K5KS2FC2HX", "agent pubkey");
  assert(owner.publicKey() === "GC7LPAMUG6G5H7NCNHXKPZP4GEJQJE64CV7PCBIT32YM3JIAPH7UJQVG", "owner pubkey");
  // Error extraction.
  const errs = extractErrors({ error: "Error(Auth, InvalidAction) #3221", events: [] });
  assert(errs.codes.includes(3221) && errs.named.includes("Error(Auth, InvalidAction)"), "error extraction");
  // Signer ScVal shape.
  const sv = signerScVal(agent);
  assert(sv.switch().name === "scvVec" && sv.vec().length === 3, "signer scval");
  // Context counting on a synthetic batcher invocation tree.
  const inv = (contract, subs = []) => new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(),
        functionName: "transfer", args: [],
      })),
    subInvocations: subs,
  });
  assert(countContexts(inv(CFG.token), "W") === 1, "direct transfer = 1 context");
  assert(countContexts(inv(CFG.policy, [inv(CFG.token), inv(CFG.token)]), "W") === 3,
    "batcher tree counts root too (harness passes explicit contexts for batcher)");
  console.log("selftest OK");
}

function dryRun() {
  selftest();
  for (const [label, path] of [["agent wallet WASM", CFG.agentWasm], ["batcher WASM", CFG.batcherWasm]]) {
    console.log(`${label}: ${path} ${existsSync(path) ? `present (${readFileSync(path).length} bytes)` : "MISSING — build with: stellar contract build"}`);
  }
  console.log(`RPC: ${CFG.rpcUrl}\nverifier=${CFG.verifier}\npolicy=${CFG.policy}\ntoken=${CFG.token}`);
  console.log(`feePayer=${fee.publicKey()}\nagent=${agent.publicKey()}\nowner=${owner.publicKey()}\nmerchant=${CFG.merchant}\nnativeSac=${NATIVE_SAC}`);
  console.log("dry-run OK (no network calls made)");
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--selftest")) return selftest();
  if (args.includes("--dry-run")) return dryRun();
  const onlyArg = args.find((a) => a.startsWith("--only"));
  const only = onlyArg ? onlyArg.split("=")[1]?.split(",").map(Number)
    ?? args[args.indexOf(onlyArg) + 1]?.split(",").map(Number) : null;
  const want = (id) => !only || only.includes(id);

  const startedAt = new Date();
  const startLedger = await latestLedger();
  console.log(`CapProof attack run on testnet, ledger ${startLedger}, fee payer ${fee.publicKey()}`);
  if (want(1) || want(7)) await s1AndS7();
  if (want(2)) await s2();
  if (want(4) || want(5)) await s4AndS5();
  if (want(9)) await s9();
  if (want(3)) await s3();
  if (want(6)) await s6();
  if (args.includes("--scenario8") || want(8) && only) await s8();
  writeReport(startedAt, startLedger);
  const fails = results.filter((s) => s.verdict === "FAIL");
  console.log(results.map((s) => `scenario ${s.id}: ${s.verdict}`).join("\n"));
  if (fails.length) process.exitCode = 1;
}

main().catch((e) => { console.error("FATAL", e.message); process.exitCode = 2; });
