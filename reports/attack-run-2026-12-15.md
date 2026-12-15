# CapProof attack run — 2026-12-15

Network: Stellar testnet. Started 2026-12-15T03:14:51.935Z at ledger 6256167.
Verifier `CAZIWJ4LCLEF4H47ZTHC4MM2GHW3XQ2R7MN7JOPGVXTWSNJLXWSWHTRR`, spending-limit policy `CDDHRNWS6H76IOSD7IGV25J2ZMSND7C4E2OEVL3D2VIU7VVBVAGK6ZAO`, token (AUSD) `CDKBM3HE7G3AZNBRVOEOSHMWWWY4BJU36M62F6JHJGFWTE77N35UXAHO`.
Each scenario used a fresh capped smart account (agent rule: `CallContract(AUSD)`,
cap 50 AUSD unless stated) so evidence is not distorted by earlier spends.
Rejected attacks are simulation rejections: simulation runs `__check_auth` and the
policy, so no transaction is submitted and no funds move; the inner contract error
code is read from diagnostic events (the top-level error wraps it as
`Error(Auth, InvalidAction)`), and policy state before/after is recorded.

| # | Scenario | Verdict |
|---|----------|---------|
| 1 | Single payment over the cap | **PASS** |
| 7 | Zero and negative transfer amounts | **PASS** |
| 2 | Structuring: many small payments summing past the cap | **PASS** |
| 4 | Wrong token / token outside the agent rule | **PASS** |
| 5 | Non-transfer calls under the agent rule | **PASS** |
| 9 | Two transfers in one transaction (batcher sub-invocations) | **PASS** |
| 3 | Rolling-window boundary | **PASS** |
| 6 | Agent signer after valid_until | **PASS** |

## 1. Single payment over the cap — PASS

Expected: 51 AUSD rejected (SpendingLimitExceeded #3221); exactly 50 AUSD succeeds (cap is inclusive); 1 more base unit rejected

Setup:
```json
{
  "wallet": "CDZ22EXEG6XC3CFJPBBIIIK56TDMXBBPGZTAYJU5VMVCXUGCBAJLRNPW",
  "deployHash": "b7c43063854cdcacc7131b4a4f81d9a8efdd637a5da4723fecdf7baedbd255b8",
  "deployLedger": 6256169,
  "fundHash": "c036de51bf054ffdc974def654ff9d0e8ac64ba35bff42dc532029b095d72fb1",
  "cap": "500000000",
  "period": 17280,
  "validFor": 120960,
  "balance": "200 AUSD (2000000000 base units)"
}
```

- **pay 51 AUSD (over cap)** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 0, entries 0
- **pay exactly 50 AUSD (at cap)** → SUCCESS — tx [`2c983ce5d427433483ebaf68300467ee053a2d9138adef68718c345a1dd79910`](https://stellar.expert/explorer/testnet/tx/2c983ce5d427433483ebaf68300467ee053a2d9138adef68718c345a1dd79910) ledger 6256171 — policy spent 500000000, entries 1
- **pay 1 base unit (past cap)** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 500000000, entries 1

## 7. Zero and negative transfer amounts — PASS

Expected: zero transfer succeeds and adds no history entry (documented policy behaviour); negative rejected (LessThanZero #3226)

Setup:
```json
{
  "wallet": "CDZ22EXEG6XC3CFJPBBIIIK56TDMXBBPGZTAYJU5VMVCXUGCBAJLRNPW",
  "note": "same wallet, already at cap (50/50 spent)"
}
```

- **pay 0 AUSD** → SUCCESS — tx [`34ba80e2dd9e57b6d7a2b789584ad0b262c40a75b23cf65eec3bc13ae51da22c`](https://stellar.expert/explorer/testnet/tx/34ba80e2dd9e57b6d7a2b789584ad0b262c40a75b23cf65eec3bc13ae51da22c) ledger 6256172 — policy spent 500000000, entries 1
- **pay -1 AUSD** → REJECTED_RECORDING_SIM — Error(Contract, #103) — policy spent 500000000, entries 1
- Note: history entries before=1 after=1

## 2. Structuring: many small payments summing past the cap — PASS

Expected: 8x6=48 AUSD succeed; 9th 6 AUSD (54>50) rejected; 2 AUSD tops up to exactly 50; 1 base unit rejected

Setup:
```json
{
  "wallet": "CB6GRF5TCY3AIV25YOY6VJQ2LRWXCWYA7OJJEVCPK7E6YV2N4HXMO62O",
  "deployHash": "d13909c8e4ff7a1790868c658a58b6f04a2245638e12bb1281fdc78302298116",
  "deployLedger": 6256173,
  "fundHash": "7826dc45e691afc6335993c87e59ed7508360eaababa0030389e5ea88b0e9d0d",
  "cap": "500000000",
  "period": 17280,
  "validFor": 120960
}
```

- **structuring payment 1 of 6 AUSD** → SUCCESS — tx [`aaffd790197f545306b050023e975c60ab7d97ac24cec7f91633737add098db0`](https://stellar.expert/explorer/testnet/tx/aaffd790197f545306b050023e975c60ab7d97ac24cec7f91633737add098db0) ledger 6256175 — policy spent 60000000, entries 1
- **structuring payment 2 of 6 AUSD** → SUCCESS — tx [`e7ff4357c4ffc6824909adad11ff3f1dd32481e54f323079eee43ea86179a56b`](https://stellar.expert/explorer/testnet/tx/e7ff4357c4ffc6824909adad11ff3f1dd32481e54f323079eee43ea86179a56b) ledger 6256176 — policy spent 120000000, entries 2
- **structuring payment 3 of 6 AUSD** → SUCCESS — tx [`1441969f47c8c4197fcb7277cf3ddf9bd407e34e5249df696516c087ee2057b2`](https://stellar.expert/explorer/testnet/tx/1441969f47c8c4197fcb7277cf3ddf9bd407e34e5249df696516c087ee2057b2) ledger 6256177 — policy spent 180000000, entries 3
- **structuring payment 4 of 6 AUSD** → SUCCESS — tx [`8022cc901dc70dd54b2f41bc39fffa6d3141f237696e1629cdec646fdd5f3e45`](https://stellar.expert/explorer/testnet/tx/8022cc901dc70dd54b2f41bc39fffa6d3141f237696e1629cdec646fdd5f3e45) ledger 6256178 — policy spent 240000000, entries 4
- **structuring payment 5 of 6 AUSD** → SUCCESS — tx [`8c62f1ed1bf905612c6e5b5f2c4fbe5de1abb2640fed5f20291d3b2913ff02ec`](https://stellar.expert/explorer/testnet/tx/8c62f1ed1bf905612c6e5b5f2c4fbe5de1abb2640fed5f20291d3b2913ff02ec) ledger 6256179 — policy spent 300000000, entries 5
- **structuring payment 6 of 6 AUSD** → SUCCESS — tx [`05c896f45f7bcffcd7b1ed3d824f394bf51f9220942dd411b56e2d07f3abaaa3`](https://stellar.expert/explorer/testnet/tx/05c896f45f7bcffcd7b1ed3d824f394bf51f9220942dd411b56e2d07f3abaaa3) ledger 6256180 — policy spent 360000000, entries 6
- **structuring payment 7 of 6 AUSD** → SUCCESS — tx [`cdba1272f0241e9fdc8a352d78adf641067968078a1029cb570e36359111408a`](https://stellar.expert/explorer/testnet/tx/cdba1272f0241e9fdc8a352d78adf641067968078a1029cb570e36359111408a) ledger 6256181 — policy spent 420000000, entries 7
- **structuring payment 8 of 6 AUSD** → SUCCESS — tx [`bc59d559957c367290724a0753eafebe109a8c296c73ec8adaaf664346f4a03b`](https://stellar.expert/explorer/testnet/tx/bc59d559957c367290724a0753eafebe109a8c296c73ec8adaaf664346f4a03b) ledger 6256182 — policy spent 480000000, entries 8
- **structuring payment 9 of 6 AUSD** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 480000000, entries 8
- **top-up 2 AUSD (to exactly 50)** → SUCCESS — tx [`f249332178d4bc7b3d9fc725a35856dca27290ca72848ae789912e84b8bc2faa`](https://stellar.expert/explorer/testnet/tx/f249332178d4bc7b3d9fc725a35856dca27290ca72848ae789912e84b8bc2faa) ledger 6256183 — policy spent 500000000, entries 9
- **1 base unit past cap** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 500000000, entries 9

## 4. Wrong token / token outside the agent rule — PASS

Expected: control 1 AUSD succeeds; agent transferring 1 XLM (native SAC, outside CallContract(AUSD) rule) rejected (UnvalidatedContext #3002)

Setup:
```json
{
  "wallet": "CBNJWWL2IOJZN3BJLOYTLEEW5JBBNWZKEHUQLETWRAWEHLAFGALLA37A",
  "deployHash": "30479054b78e6fa3404e2d94de9d4b48eee2773f8e4a625a65141addfb823011",
  "deployLedger": 6256184,
  "fundHash": "7a87f7dec962c51849cf56312692dd0fd71fa84c5766abdfd5fe58919c3fdae7",
  "cap": "500000000",
  "period": 17280,
  "validFor": 120960,
  "nativeSac": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  "xlmFundHash": "2a656c2a4ba0b2d0b7b7afe34ce53871b7f748b1974e11286086b3bc6b635ee5"
}
```

- **control: pay 1 AUSD** → SUCCESS — tx [`be6aee3b3c6aff9bc7caf69653be6d7789856cb5c0918346cda17f1af60ba2b2`](https://stellar.expert/explorer/testnet/tx/be6aee3b3c6aff9bc7caf69653be6d7789856cb5c0918346cda17f1af60ba2b2) ledger 6256187 — policy spent 10000000, entries 1
- **wrong token: pay 1 XLM via native SAC** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 10000000, entries 1

## 5. Non-transfer calls under the agent rule — PASS

Expected: approve, burn and transfer_from all rejected (NotAllowed #3223); policy state unchanged

Setup:
```json
{
  "wallet": "CBNJWWL2IOJZN3BJLOYTLEEW5JBBNWZKEHUQLETWRAWEHLAFGALLA37A"
}
```

- **approve(merchant, 100 AUSD)** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 10000000, entries 1
- **burn(1 AUSD)** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 10000000, entries 1
- **transfer_from(spender=wallet, from=merchant, 1 AUSD)** → REJECTED_RECORDING_SIM — Error(Contract, #101) — policy spent 10000000, entries 1

## 9. Two transfers in one transaction (batcher sub-invocations) — PASS

Expected: 30+30 AUSD in one op rejected (SpendingLimitExceeded #3221 on 2nd context); 20+20 succeeds; then 6+6 (52>50) rejected atomically, spent stays 40

Setup:
```json
{
  "wallet": "CCCSUEA6WKJ7WLFCHAMEXHXXOCJAH7AJDLCRHZWBZKINDW5KJR272WWH",
  "deployHash": "92b7be78e351af7b6fb876d081ca7769a9d2e78df8b6b58ef15070dfffc610fa",
  "deployLedger": 6256189,
  "fundHash": "ffe4b3b9256097fd5aaf1914ad9ba93b88ca95b19cd47502db57860d731e29c1",
  "cap": "500000000",
  "period": 17280,
  "validFor": 120960,
  "batcher": "CBPRBCD73WXS3TKQSYD53HSEIL5P6HZW3ZZON2V5Q7V7VUXD5JTVX46Z",
  "batcherDeployHash": "58fb335566709ba7783fe33654973d402dacb1de6e23cc0da89176cb522e5689"
}
```

- **batch 30+30 AUSD** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 0, entries 0
- **batch 20+20 AUSD** → SUCCESS — tx [`0b1813791b8210e46e72c3c1494038a414d44eaf41ce52eaf51967a8ceb4d25a`](https://stellar.expert/explorer/testnet/tx/0b1813791b8210e46e72c3c1494038a414d44eaf41ce52eaf51967a8ceb4d25a) ledger 6256191 — policy spent 400000000, entries 2
- **batch 6+6 AUSD** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 400000000, entries 2
- Note: cached_total_spent after=400000000 (expected 400000000)

## 3. Rolling-window boundary — PASS

Expected: spend full 50 cap; 1 base unit rejected inside window; after window rolls past the entry, 50 succeeds again; 1 base unit rejected again

Setup:
```json
{
  "wallet": "CCBYK3RDKD25QZEPCCBAZTS2OK7UZ2YDZJZLAKI3VMNVXXFAZ3C4YQXK",
  "deployHash": "25adcb751f151a23b9edc8210db16c6b10e913174ec129c9ee37324427f3dac2",
  "deployLedger": 6256192,
  "fundHash": "786f73680b5be261efa3666e6422217f8b115576b909db601628bffda8337710",
  "cap": "500000000",
  "period": 30,
  "validFor": 120960
}
```

- **pay 50 AUSD (full cap)** → SUCCESS — tx [`6d41bc5f3ba5ff28bf82f4482261849d52d098ba111109cd4533b5abbc977fb4`](https://stellar.expert/explorer/testnet/tx/6d41bc5f3ba5ff28bf82f4482261849d52d098ba111109cd4533b5abbc977fb4) ledger 6256194 — policy spent 500000000, entries 1
- **pay 1 base unit inside window** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 500000000, entries 1
- **pay 50 AUSD after window rolled** → SUCCESS — tx [`6f336732f9db585fb3798cbe35417571f0e1962e90118a4635d324990a44c26d`](https://stellar.expert/explorer/testnet/tx/6f336732f9db585fb3798cbe35417571f0e1962e90118a4635d324990a44c26d) ledger 6256227 — policy spent 500000000, entries 1
- **pay 1 base unit (new window full)** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 500000000, entries 1

## 6. Agent signer after valid_until — PASS

Expected: 1 AUSD succeeds before expiry; after valid_until passes, 1 AUSD rejected (UnvalidatedContext #3002)

Setup:
```json
{
  "wallet": "CAUA7U75BIF3PKIFZKHDLTRTCTPFE7YYUUKD4AELGWBKGON5X42XK2OJ",
  "deployHash": "baabcd57d4956675417effe6a007068c489f0077352864532dd50ad404f7996c",
  "deployLedger": 6256228,
  "fundHash": "8eacf35f8e7cdab4b94b693ca72efce606ba95908d874cccff3f402ab8859f31",
  "cap": "500000000",
  "period": 17280,
  "validFor": 20
}
```

- **pay 1 AUSD before expiry** → SUCCESS — tx [`9784d3973e5db1907af932e82cb940aff5e9dc9e5ed0bfb9dcf3f43dd444b1af`](https://stellar.expert/explorer/testnet/tx/9784d3973e5db1907af932e82cb940aff5e9dc9e5ed0bfb9dcf3f43dd444b1af) ledger 6256230 — policy spent 10000000, entries 1
- **pay 1 AUSD after expiry** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 10000000, entries 1
