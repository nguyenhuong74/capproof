# CapProof

**Adversarial verification of spending limits for agent wallets on Stellar testnet.**

Agent wallets promise a hard cap: "this agent key can spend at most X per period,
only on this token, only until this ledger." CapProof checks whether that promise
actually holds. It deploys a capped smart account, then attacks its own limit —
oversized single payments, structuring (many small payments that add up past the
cap), rolling-window boundary timing, wrong-token calls, non-`transfer` calls,
expired signers, zero/negative amounts, and history exhaustion — and emits a
PASS/FAIL report where every scenario is backed by a testnet transaction hash
anyone can verify on an explorer.

Built for **Stellar Hacks: Full Orbit** (DoraHacks). Testnet only; no real funds.

- **Demo video (90s):** https://youtu.be/4vC-krnC3Gg
- **DoraHacks submission:** https://dorahacks.io/build/54625

## Why live testnet evidence

Local property-testing of policy bypasses already exists (e.g. Breakwater).
CapProof's angle is different: every attack runs against a real deployed smart
account on Stellar testnet, and the report links each verdict to an on-chain
transaction (or a rejected simulation with the exact contract error), so a
reviewer does not have to trust the tool's own assertions.

## Architecture

Based on the OpenZeppelin Stellar Contracts **v0.8.0** "Agent Wallet (testnet)"
walkthrough:

- **Smart account** (`contracts/agent-account`): context rule 0 = owner
  (unrestricted, recovery), context rule 1 = agent, scoped to
  `CallContract(token)`, expiring at `valid_until`, with the spending-limit
  policy attached. Adapted from OpenZeppelin's multisig account example
  (MIT); constructor replaced per the walkthrough.
- **ed25519 verifier** + **spending-limit policy**: OpenZeppelin example
  contracts, deployed as shared verifier/policy.
- **Token**: any SEP-41 token; the demo deploys OpenZeppelin's fungible
  pausable example as a test token ("AUSD").
- **Attack harness** (`scripts/`): Node + `@stellar/stellar-sdk` ^14. Signs the
  v0.8.0 auth digest (`sha256(XDR(AuthDigestPreimage { account,
  context_rule_ids, signature_payload }))`) with the agent key; a separate
  fee-payer account only pays network fees.

Pinned versions: `soroban-sdk =28.0.0`, `stellar-accounts =0.8.0`,
Stellar CLI >= 25.2.0 (developed against 30.0.1), Rust target `wasm32v1-none`.
Contracts are built with `stellar contract build`; the release profile sets
`overflow-checks = true`.

## Attack scenarios

See [`docs/attack-scenarios.md`](docs/attack-scenarios.md). In short:

1. Single payment over the cap.
2. Structuring: many small payments summing past the cap inside the window.
3. Rolling-window boundary: spend at the end of a window, spend again as it rolls.
4. Wrong token / token outside the agent rule.
5. Non-`transfer` call (`approve`, `burn`) under the agent rule.
6. Expired agent signer (`valid_until` passed).
7. Zero and negative transfer amounts.
8. History exhaustion: fill the policy's 815-entry history with tiny transfers
   and observe reject-vs-evict behaviour (a potential DoS surface).
9. Two transfers in one transaction (via an attacker-controlled batcher
   contract, since a Soroban transaction has exactly one operation), each
   under the cap, summing over it.

## Running the attack suite

Prerequisites: Rust (target `wasm32v1-none`), Stellar CLI >= 25.2.0, Node.js.
Install the harness dependency and create funded throwaway testnet identities
(the harness reads `feepayer`/`agent`/`owner` from the Stellar CLI identity
store, or from `FEE_SECRET`/`AGENT_SECRET`/`OWNER_SECRET` env vars):

```bash
npm install
for id in feepayer agent owner; do
  stellar keys generate "$id" --network testnet --fund
done
```

Then build and run:

```bash
stellar contract build            # agent wallet + batcher WASMs
node scripts/attack.mjs --dry-run # offline config/key/WASM checks
node scripts/attack.mjs           # scenarios 1-7 + 9 on testnet (~10 min)
node scripts/attack.mjs --scenario8  # + history exhaustion (slow)
```

Each scenario deploys a fresh capped wallet (reusing the deployed verifier,
spending-limit policy and AUSD token), attacks it with the agent key, and
writes `reports/attack-run-<date>.md` + `.json`: setup, expected vs actual,
tx hashes for submitted transactions, and for rejected attacks the simulation
error with the inner contract error code from diagnostic events plus policy
state before/after. Keys are throwaway testnet identities from the stellar
CLI identity store (`feepayer`, `agent`, `owner`, `merchant`).

## Status

Kickoff 2026-12-14: toolchain installed, agent wallet deployed on testnet,
first in-cap payment and first over-cap rejection verified end to end.
Contract IDs and transaction hashes are recorded in
[`reports/testnet-deployments.md`](reports/testnet-deployments.md).

2026-12-15: attack harness (`scripts/attack.mjs`) and batcher contract built,
then run live on testnet: **all 9 scenarios PASS (9/9)** — the cap
held against oversized, structured, wrong-token, non-`transfer`, expired,
zero/negative, rolling-window-boundary, two-transfers-in-one-transaction, and
815-entry history-exhaustion attacks. Scenario 8 also measured the DoS
surface: filling the policy history bricks the agent for positive transfers
until entries roll out of the window (~1 day at the default period), at a
testnet fee cost of ~9.95 XLM. Full evidence with tx hashes in
[`reports/attack-run-2026-12-15.md`](reports/attack-run-2026-12-15.md).

## Safety

Testnet only. Keys used here are throwaway testnet keys funded by friendbot;
never reuse them, and never point this tool at mainnet or real funds.
