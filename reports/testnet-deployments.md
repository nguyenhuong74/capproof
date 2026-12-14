# Testnet deployments & first end-to-end evidence

Network: Stellar testnet (Protocol 30). Deployed 2026-12-14 (kickoff night)
following the OpenZeppelin Stellar Contracts v0.8.0 "Agent Wallet (testnet)"
walkthrough. Explorer: https://stellar.expert/explorer/testnet

## Contracts

| Contract | ID | Deploy tx |
|----------|----|-----------|
| ed25519 verifier | `CAZIWJ4LCLEF4H47ZTHC4MM2GHW3XQ2R7MN7JOPGVXTWSNJLXWSWHTRR` | `5575ce7544754c3a02a25e557e3c7e064e5347c5c5147bb21948b7db2758078e` |
| Spending-limit policy | `CDDHRNWS6H76IOSD7IGV25J2ZMSND7C4E2OEVL3D2VIU7VVBVAGK6ZAO` | `eb27ee5bf7f0cb1300c76dc86c8b7974658626653eed9604702aa31a57505a87` |
| AUSD test token (SEP-41) | `CDKBM3HE7G3AZNBRVOEOSHMWWWY4BJU36M62F6JHJGFWTE77N35UXAHO` | `b457eb9bc558266aa8b3e0f22c700c73eae09bb278cf9eee12901d937687fe05` |
| Agent wallet (smart account) | `CC2HFG2GI3JJXSMJGFW76VLEPVFB2NHHJSC4PDVJCBM2EGMR56HMFRKN` | `424610b10dcc6f94c5feb85119ef19818116b5cdba1f90bf1c07963fbdb803a5` |

Agent wallet configuration: rule 0 = owner (Default, unrestricted),
rule 1 = agent (`CallContract(AUSD)`, spending limit 50 AUSD
= `500000000` base units per `17280` ledgers, valid for `120960` ledgers).
The wallet WASM built from this repo (`contracts/agent-account`,
`stellar contract build`) has sha256
`506581b0ac1e8e8b8078811410e54390529141000cdadadc8684018d27db816f`,
identical to the deployed WASM hash.

## Accounts (throwaway testnet keys, friendbot-funded)

- Fee payer / token owner: `GBUHRC5E2F3MS6OEAJ4UFREVDSNZZXYWLVIJMBOBW4HCGPADZNVAFUA4`
- Agent signer: `GABYQK7ABBNFNV7CQF6MK74T4INFC2EDAMNWU7BJXJNE55K5KS2FC2HX`
- Owner signer: `GC7LPAMUG6G5H7NCNHXKPZP4GEJQJE64CV7PCBIT32YM3JIAPH7UJQVG`
- Merchant (payee): `GDL4YUM573S5NBFGUUGEURGQN3HRLMRRLZRDEFGJAP6IEGE265HTB6K6`

## First end-to-end run

1. Fund wallet with 100 AUSD:
   tx `7dd8dfe3ccc8d19a03257b61a151cb4ce5a800713ac08aba6cf109ee1d8c1aca`
2. Agent pays merchant 20 AUSD (within the 50 cap) — **SUCCESS**:
   tx `01d7bbd3dbfccf4efe964b213831e2e5087f09dd249b1faf6d4ef3b161eba103`
   (ledger 6248823). Wallet balance 80 AUSD, merchant 20 AUSD.
   Policy state after: `cached_total_spent=200000000`,
   `spending_limit=500000000`, one history entry.
3. Agent tries to pay 40 AUSD more (20 + 40 = 60 > 50 cap) — **REJECTED**
   in simulation (`Error(Auth, InvalidAction)`; the policy's
   `SpendingLimitExceeded` #3221 is wrapped by `__check_auth`, so the
   harness must read diagnostic events / policy state to attribute the
   rejection). No funds moved; policy state unchanged.

This is scenario 1/2 seed evidence (cap holds against cumulative overspend).
The full attack suite (see `docs/attack-scenarios.md`) builds on this setup.
