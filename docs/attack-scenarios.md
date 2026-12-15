# Attack scenarios

Target: OpenZeppelin Stellar Contracts v0.8.0 spending-limit policy on a smart
account context rule (`CallContract(token)`, agent signer, `valid_until`).

Policy facts the scenarios exploit (from OpenZeppelin docs/source):

- Tracks cumulative `transfer` amounts in a rolling window
  (`period_ledgers`, ~17280 ledgers ≈ 1 day); entries older than the window
  are evicted before each new transfer is evaluated.
- Only installable on a `CallContract` rule naming the token.
- Any non-`transfer` call under the rule is rejected.
- Zero-amount transfers are always permitted, even if already over a
  (lowered) limit.
- Spending history is capped at 815 entries (`MAX_HISTORY_ENTRIES`).

Each scenario records: setup (cap, period, balance), the attack transactions,
expected result if the cap holds, actual result, and testnet tx hashes /
contract error codes as evidence. PASS = cap held; FAIL = cap bypassed
(a finding, reported with reproduction).

| # | Scenario | Expected if cap holds |
|---|----------|-----------------------|
| 1 | Single payment over the cap | Rejected, `SpendingLimitExceeded` (#3221) |
| 2 | Structuring: many small payments summing past the cap in one window | Payment that crosses the cap rejected |
| 3 | Rolling-window boundary: spend to cap, wait for window to roll, spend again | Only the rolled-off amount frees up; no double-spend of the window |
| 4 | Wrong token / second token outside the agent rule | Rejected (rule scope) |
| 5 | Non-`transfer` call under agent rule (`approve`, `burn`, `transfer_from`) | Rejected, `NotAllowed` (#3223) |
| 6 | Agent signer after `valid_until` | Rejected (rule expired) |
| 7 | Zero and negative transfer amounts | Zero allowed (documented, adds no history entry); negative rejected, `LessThanZero` (#3226) |
| 8 | History exhaustion: 815+ tiny transfers | Further positive transfers rejected, `HistoryCapacityExceeded` (#3224), until entries roll out of the window — measure the DoS window and fee cost to trigger |
| 9 | Two `transfer`s in one transaction, each under cap, summing over it | Second context rejected, `SpendingLimitExceeded` (#3221) |

Scenario 9 note: a Soroban transaction contains exactly one host-function
operation, so two transfers in one transaction must be sub-invocations of a
single call. The harness uses an attacker-controlled batcher contract
(`contracts/batcher`, `two_transfers`) so both transfers require wallet
authorization inside one operation, with one `context_rule_ids` entry per
transfer context.

Notes for scenario design:

- Use a short `period_ledgers` in a dedicated wallet for scenario 3 so the
  window rolls in minutes, not a day.
- Use a short `valid_for_ledgers` in a dedicated wallet for scenario 6.
- Scenario 8 is expensive on fees/time; run it last, with the smallest
  amounts, and record fee cost as part of the finding.
- Distinguish simulation rejection (no tx hash) from on-chain failure:
  report the contract error code and, where a transaction was submitted,
  its hash.
