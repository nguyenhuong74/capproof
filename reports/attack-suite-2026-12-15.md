# Attack suite status — 2026-12-15

## What happened today

The attack harness is built and ready, but the live testnet run could not be
executed from the session that built it: that session's egress policy denies
all outbound POST requests (`proactivity_read_only_preparation`), and every
Soroban RPC call — `simulateTransaction` and `sendTransaction` alike — is a
POST. GET requests work, which is how the kickoff evidence below was
re-verified, but no new transaction could be simulated or submitted, and no
workaround was attempted.

So, plainly: **no scenario verdicts yet.** Nothing below claims a PASS that
was not observed on-chain. The one command that runs the suite from a normal
session (the same kind of session that deployed the kickoff wallet) is:

```bash
cd capproof
node scripts/attack.mjs            # scenarios 1,2,3,4,5,6,7,9; ~10 min
                                   # (includes rolling-window and expiry waits)
node scripts/attack.mjs --scenario8  # additionally history exhaustion (slow)
```

The run writes `reports/attack-run-<date>.md` + `.json` with per-attempt
setup, expected vs actual, tx hashes for submitted transactions, and for
rejected attacks the simulation error plus the inner contract error code
extracted from diagnostic events (`__check_auth` wraps policy errors as
`Error(Auth, InvalidAction)`), with policy state before/after each attempt.

## What was built

- `scripts/attack.mjs` — self-contained harness. Deploys a **fresh capped
  wallet per scenario group** (reusing the kickoff verifier/policy/AUSD, so
  the kickoff wallet's existing 20/50 AUSD spend does not distort evidence),
  signs with the agent key using the v0.8.0 auth digest, and records
  PASS/FAIL per scenario against explicit expectations:
  1. Single over-cap payment (51 rejected, exactly 50 succeeds, +1 base unit rejected)
  2. Structuring (8×6 succeeds, 9th rejected, top-up to exactly 50, +1 rejected)
  3. Rolling window (dedicated wallet, `period_ledgers=30`, waits for roll)
  4. Wrong token (native XLM via the Stellar Asset Contract, outside the
     `CallContract(AUSD)` rule; wallet pre-funded with XLM so the rejection
     cannot be confused with insufficient balance)
  5. Non-`transfer` calls (`approve`, `burn`, `transfer_from` → `NotAllowed` #3223)
  6. Expired signer (dedicated wallet, `valid_for_ledgers=20`, waits past expiry)
  7. Zero (succeeds at cap, adds no history entry) and negative (rejected, #3226)
  9. Two transfers in one transaction — a Soroban transaction has exactly one
     host-function operation, so this goes through the new attacker-controlled
     `contracts/batcher` (`two_transfers` sub-invocations, 30+30 rejected,
     20+20 succeeds, 6+6 rejected atomically)
  8. History exhaustion is implemented behind `--scenario8` (815 × 1 base
     unit, batched 25/tx through the batcher, then the 816th must hit
     `HistoryCapacityExceeded` #3224) but is **deferred by default**: even
     batched it is the longest run, and unbatched it would be 815 sequential
     transactions (~0.13 XLM testnet fee each at kickoff prices, over an hour
     of ledger time). Run it once the other verdicts are in.
- `contracts/batcher` — builds clean (`stellar contract build`, wasm hash
  `6a2fe77e…806a`, 1628 bytes).
- Offline checks pass: `node scripts/attack.mjs --dry-run` (key identities
  resolve to the kickoff public keys, both WASMs present, error-code
  extraction and context counting unit-checked). No network calls in dry-run.

## Kickoff evidence re-verified today (Horizon, GET)

| Tx | Result | Ledger |
|----|--------|--------|
| `424610b10dcc6f94c5feb85119ef19818116b5cdba1f90bf1c07963fbdb803a5` (wallet deploy) | success | 6248819 |
| `7dd8dfe3ccc8d19a03257b61a151cb4ce5a800713ac08aba6cf109ee1d8c1aca` (fund 100 AUSD) | success | 6248820 |
| `01d7bbd3dbfccf4efe964b213831e2e5087f09dd249b1faf6d4ef3b161eba103` (agent pays 20 AUSD) | success | 6248823 |

Fee payer balance ≈ 9,987.84 XLM (testnet) at ledger 6254210 — ample for the
full suite including scenario 8. The kickoff wallet's 20 AUSD spend is still
inside its 17280-ledger window; the harness does not reuse that wallet.

## Remaining

1. Run `node scripts/attack.mjs` from a session with POST egress; commit the
   generated `reports/attack-run-<date>.*`.
2. Then `--scenario8` for the history-exhaustion / DoS measurement.
3. Public GitHub remote still needed before DoraHacks submission (waiting on
   Hoai's GitHub login; two device codes expired overnight).
4. README polish + optional demo video; submit before 03:00 30/12 (VN).
