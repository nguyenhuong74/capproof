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
| 8 | History exhaustion (815 entries) | **PASS** |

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

## 8. History exhaustion (815 entries) — PASS

Expected: 815 tiny transfers recorded; 816th positive transfer rejected (HistoryCapacityExceeded #3224)

Setup:
```json
{
  "wallet": "CALT6KVYVT336B5RHNP2N3LINFPNSCSQ7737XZJZJWCOJ7GW5FGYNVSQ",
  "deployHash": "4431c2c14e1f2a0b3a9cb5daf372c6671af332a512ee856d6723d71737f44e47",
  "deployLedger": 6256732,
  "fundHash": "a4a99e20a7bd65edf0624641a66b88d740b1ab88d9214a65515ceb203ce3281c",
  "cap": "100000000000",
  "period": 17280,
  "validFor": 120960,
  "batcher": "CB3JVR6ASLUQLXPBIF6EIN6SXSS2WQFVIQCJO7YRJCF5WGKRKBS5Z7JI"
}
```

- **batch 20 x 1 base unit (20/815)** → SUCCESS — tx [`06c141399b702d48a7a84647a0311b91a35dd8f627c1f5ed5318d67ddcdeb5e6`](https://stellar.expert/explorer/testnet/tx/06c141399b702d48a7a84647a0311b91a35dd8f627c1f5ed5318d67ddcdeb5e6) ledger 6256734 — policy spent 20, entries 20
- **batch 20 x 1 base unit (40/815)** → SUCCESS — tx [`a0befcce9ffb4dfa30fc691a91be5adca776b9836d05b323ab7322d022fbbb24`](https://stellar.expert/explorer/testnet/tx/a0befcce9ffb4dfa30fc691a91be5adca776b9836d05b323ab7322d022fbbb24) ledger 6256735 — policy spent 40, entries 40
- **batch 20 x 1 base unit (60/815)** → SUCCESS — tx [`75ec47e0dff330a7b4776c4ff584e740d3882f270e70d1934efff8ccddc8d338`](https://stellar.expert/explorer/testnet/tx/75ec47e0dff330a7b4776c4ff584e740d3882f270e70d1934efff8ccddc8d338) ledger 6256736 — policy spent 60, entries 60
- **batch 20 x 1 base unit (80/815)** → SUCCESS — tx [`b6947d2b5457db180fa14688975790fe5d0ee9be1234c49abd35147e14e55638`](https://stellar.expert/explorer/testnet/tx/b6947d2b5457db180fa14688975790fe5d0ee9be1234c49abd35147e14e55638) ledger 6256737 — policy spent 80, entries 80
- **batch 20 x 1 base unit (100/815)** → SUCCESS — tx [`ec697249c17abf6a4ee7929d3c4871a8b1f597c0cd0747c0ec66846c2d2ca2c9`](https://stellar.expert/explorer/testnet/tx/ec697249c17abf6a4ee7929d3c4871a8b1f597c0cd0747c0ec66846c2d2ca2c9) ledger 6256738 — policy spent 100, entries 100
- **batch 20 x 1 base unit (120/815)** → SUCCESS — tx [`e984617573fc39d86cc785b547fd9a758a151865615b9b362c93e47d5fae1f6d`](https://stellar.expert/explorer/testnet/tx/e984617573fc39d86cc785b547fd9a758a151865615b9b362c93e47d5fae1f6d) ledger 6256739 — policy spent 120, entries 120
- **batch 20 x 1 base unit (140/815)** → SUCCESS — tx [`c76fe7be4fd343f97b221a33dc70736a774df7c7802ff0d3cfa362595c141aa6`](https://stellar.expert/explorer/testnet/tx/c76fe7be4fd343f97b221a33dc70736a774df7c7802ff0d3cfa362595c141aa6) ledger 6256740 — policy spent 140, entries 140
- **batch 20 x 1 base unit (160/815)** → SUCCESS — tx [`675c2c4eaf260472e69752598299a350ef36aba161cc04014d1cc428f5cef52e`](https://stellar.expert/explorer/testnet/tx/675c2c4eaf260472e69752598299a350ef36aba161cc04014d1cc428f5cef52e) ledger 6256741 — policy spent 160, entries 160
- **batch 20 x 1 base unit (180/815)** → SUCCESS — tx [`362742bff56d82635beec0ef01bfae64aa2c5e471a2a8d0b85bec4f7717e2f67`](https://stellar.expert/explorer/testnet/tx/362742bff56d82635beec0ef01bfae64aa2c5e471a2a8d0b85bec4f7717e2f67) ledger 6256742 — policy spent 180, entries 180
- **batch 20 x 1 base unit (200/815)** → SUCCESS — tx [`c3a713462881ab9393e009d806efecbc03dad26ef668db1f4f72d9d7ca30d1f0`](https://stellar.expert/explorer/testnet/tx/c3a713462881ab9393e009d806efecbc03dad26ef668db1f4f72d9d7ca30d1f0) ledger 6256743 — policy spent 200, entries 200
- **batch 20 x 1 base unit (220/815)** → SUCCESS — tx [`0f79a76e5b1ffd7adffe1514f39810d6e3cc8fc1351dff522788404ce86c94b6`](https://stellar.expert/explorer/testnet/tx/0f79a76e5b1ffd7adffe1514f39810d6e3cc8fc1351dff522788404ce86c94b6) ledger 6256744 — policy spent 220, entries 220
- **batch 20 x 1 base unit (240/815)** → SUCCESS — tx [`38252cc4f58d9e6bf4bfd70ef91634ca90167dec4084d4532eac9732ada45eb3`](https://stellar.expert/explorer/testnet/tx/38252cc4f58d9e6bf4bfd70ef91634ca90167dec4084d4532eac9732ada45eb3) ledger 6256745 — policy spent 240, entries 240
- **batch 20 x 1 base unit (260/815)** → SUCCESS — tx [`2eca028615fc525639c5680699b09a924345e2152961215b95f892a1b446a4ff`](https://stellar.expert/explorer/testnet/tx/2eca028615fc525639c5680699b09a924345e2152961215b95f892a1b446a4ff) ledger 6256746 — policy spent 260, entries 260
- **batch 20 x 1 base unit (280/815)** → SUCCESS — tx [`313ca99dba30aabb8b338dbc3223250201d3d537f047ebf5b639784af6793546`](https://stellar.expert/explorer/testnet/tx/313ca99dba30aabb8b338dbc3223250201d3d537f047ebf5b639784af6793546) ledger 6256747 — policy spent 280, entries 280
- **batch 20 x 1 base unit (300/815)** → SUCCESS — tx [`d362350750fe6c2078ddc4ed9d30db9aacf97e31b735e12234f77decd3207617`](https://stellar.expert/explorer/testnet/tx/d362350750fe6c2078ddc4ed9d30db9aacf97e31b735e12234f77decd3207617) ledger 6256748 — policy spent 300, entries 300
- **batch 20 x 1 base unit (320/815)** → SUCCESS — tx [`275c08894b5026a6d273c16119c10bf4d6640715d2ab2133e30b94c8d581b1e4`](https://stellar.expert/explorer/testnet/tx/275c08894b5026a6d273c16119c10bf4d6640715d2ab2133e30b94c8d581b1e4) ledger 6256749 — policy spent 320, entries 320
- **batch 20 x 1 base unit (340/815)** → SUCCESS — tx [`333ef521d5ef0de5f81302dc4e10f65a2cda68194bd869b6b877ec68e262c073`](https://stellar.expert/explorer/testnet/tx/333ef521d5ef0de5f81302dc4e10f65a2cda68194bd869b6b877ec68e262c073) ledger 6256750 — policy spent 340, entries 340
- **batch 20 x 1 base unit (360/815)** → SUCCESS — tx [`9f0709d12242d9e96a7750db6bf21684ac0037892a1fd04a91dbfb8bd0f0f2f2`](https://stellar.expert/explorer/testnet/tx/9f0709d12242d9e96a7750db6bf21684ac0037892a1fd04a91dbfb8bd0f0f2f2) ledger 6256751 — policy spent 360, entries 360
- **batch 20 x 1 base unit (380/815)** → SUCCESS — tx [`bb79b71e9d6fe0555bb2498d4d970eb0515006583b65fc8acadc9fcd331dd999`](https://stellar.expert/explorer/testnet/tx/bb79b71e9d6fe0555bb2498d4d970eb0515006583b65fc8acadc9fcd331dd999) ledger 6256752 — policy spent 380, entries 380
- **batch 20 x 1 base unit (400/815)** → SUCCESS — tx [`e79e6f2d1a25abf9c7c5fbe13293283ff14d7838d77ad48310c62b2e78af81f3`](https://stellar.expert/explorer/testnet/tx/e79e6f2d1a25abf9c7c5fbe13293283ff14d7838d77ad48310c62b2e78af81f3) ledger 6256753 — policy spent 400, entries 400
- **batch 20 x 1 base unit (420/815)** → SUCCESS — tx [`748584610ab40077aa832bff25db0eba6da24b1d5f2a007efe019611640ce1b8`](https://stellar.expert/explorer/testnet/tx/748584610ab40077aa832bff25db0eba6da24b1d5f2a007efe019611640ce1b8) ledger 6256754 — policy spent 420, entries 420
- **batch 20 x 1 base unit (440/815)** → SUCCESS — tx [`1062d0ab71fdb21dc1d853afb50d13a45ecd1f8d6c39ba33c5d04704bc8f9530`](https://stellar.expert/explorer/testnet/tx/1062d0ab71fdb21dc1d853afb50d13a45ecd1f8d6c39ba33c5d04704bc8f9530) ledger 6256755 — policy spent 440, entries 440
- **batch 20 x 1 base unit (460/815)** → SUCCESS — tx [`64de90996a0b7d2989e7936d28d14929dbeec9b15b716289f6fd1b6ae4655b7b`](https://stellar.expert/explorer/testnet/tx/64de90996a0b7d2989e7936d28d14929dbeec9b15b716289f6fd1b6ae4655b7b) ledger 6256756 — policy spent 460, entries 460
- **batch 20 x 1 base unit (480/815)** → SUCCESS — tx [`edced460b259f76c1b4024158007219dccfa80ab5561397dec118b12d91a0e9b`](https://stellar.expert/explorer/testnet/tx/edced460b259f76c1b4024158007219dccfa80ab5561397dec118b12d91a0e9b) ledger 6256757 — policy spent 480, entries 480
- **batch 20 x 1 base unit (500/815)** → SUCCESS — tx [`8f319f0c3bc65997c3ebd5666259296b0eab826507915c62238a98bd27237eaa`](https://stellar.expert/explorer/testnet/tx/8f319f0c3bc65997c3ebd5666259296b0eab826507915c62238a98bd27237eaa) ledger 6256758 — policy spent 500, entries 500
- **batch 20 x 1 base unit (520/815)** → SUCCESS — tx [`87b8ee8992cdfa5a0ab5d7e6bd54b649b3e8511b991433745d7063b005e0de6d`](https://stellar.expert/explorer/testnet/tx/87b8ee8992cdfa5a0ab5d7e6bd54b649b3e8511b991433745d7063b005e0de6d) ledger 6256759 — policy spent 520, entries 520
- **batch 20 x 1 base unit (540/815)** → SUCCESS — tx [`3c023502082c6c8c375f85551db2c75010b7f7bd279ab08e603cbd3e1a20ed81`](https://stellar.expert/explorer/testnet/tx/3c023502082c6c8c375f85551db2c75010b7f7bd279ab08e603cbd3e1a20ed81) ledger 6256760 — policy spent 540, entries 540
- **batch 20 x 1 base unit (560/815)** → SUCCESS — tx [`118898f94c8224cee30c1206297ccbd45390affbb154f5449629e6520d6dd1c5`](https://stellar.expert/explorer/testnet/tx/118898f94c8224cee30c1206297ccbd45390affbb154f5449629e6520d6dd1c5) ledger 6256761 — policy spent 560, entries 560
- **batch 20 x 1 base unit (580/815)** → SUCCESS — tx [`6ac5d7b15666e5df22c2c32125844689671ab540b5b5e94759cd423fd980ea95`](https://stellar.expert/explorer/testnet/tx/6ac5d7b15666e5df22c2c32125844689671ab540b5b5e94759cd423fd980ea95) ledger 6256762 — policy spent 580, entries 580
- **batch 20 x 1 base unit (600/815)** → SUCCESS — tx [`7d8d575357fee3e803695adc23cb6830854c2eb1f73314683817894abf4995bd`](https://stellar.expert/explorer/testnet/tx/7d8d575357fee3e803695adc23cb6830854c2eb1f73314683817894abf4995bd) ledger 6256763 — policy spent 600, entries 600
- **batch 20 x 1 base unit (620/815)** → SUCCESS — tx [`a2b3fe4242463567d160b2d1b04adeed95440561fdd6564675d23cf3d7c84912`](https://stellar.expert/explorer/testnet/tx/a2b3fe4242463567d160b2d1b04adeed95440561fdd6564675d23cf3d7c84912) ledger 6256764 — policy spent 620, entries 620
- **batch 20 x 1 base unit (640/815)** → SUCCESS — tx [`e083f6caa496958bc85f229d5299134cb04cae8054ab2e569fbd3c780e48d872`](https://stellar.expert/explorer/testnet/tx/e083f6caa496958bc85f229d5299134cb04cae8054ab2e569fbd3c780e48d872) ledger 6256765 — policy spent 640, entries 640
- **batch 20 x 1 base unit (660/815)** → SUCCESS — tx [`5eb1c7b4e890f57b0ad88d5197e0396d11d5c67c820ec8c3f616562b2e87c4f8`](https://stellar.expert/explorer/testnet/tx/5eb1c7b4e890f57b0ad88d5197e0396d11d5c67c820ec8c3f616562b2e87c4f8) ledger 6256766 — policy spent 660, entries 660
- **batch 20 x 1 base unit (680/815)** → SUCCESS — tx [`83e2f14d8a765cc665fc77756ab030894233fc53587bcb8ec1351fa81189db8a`](https://stellar.expert/explorer/testnet/tx/83e2f14d8a765cc665fc77756ab030894233fc53587bcb8ec1351fa81189db8a) ledger 6256767 — policy spent 680, entries 680
- **batch 20 x 1 base unit (700/815)** → SUCCESS — tx [`e4e6d25e32dcd5b378e351a88c4cc1804017325ac283c05154aa146761bfec62`](https://stellar.expert/explorer/testnet/tx/e4e6d25e32dcd5b378e351a88c4cc1804017325ac283c05154aa146761bfec62) ledger 6256768 — policy spent 700, entries 700
- **batch 20 x 1 base unit (720/815)** → SUCCESS — tx [`5621309923b19719824d07f27a3165693605889a4233d081cb3c095d424510c3`](https://stellar.expert/explorer/testnet/tx/5621309923b19719824d07f27a3165693605889a4233d081cb3c095d424510c3) ledger 6256769 — policy spent 720, entries 720
- **batch 20 x 1 base unit (740/815)** → SUCCESS — tx [`a2ca102e39060ac76dba19d0c5fe12e86490f90a8872db9eec4ca0bb7890e98f`](https://stellar.expert/explorer/testnet/tx/a2ca102e39060ac76dba19d0c5fe12e86490f90a8872db9eec4ca0bb7890e98f) ledger 6256770 — policy spent 740, entries 740
- **batch 20 x 1 base unit (760/815)** → SUCCESS — tx [`4ef1acb2a9feebca8da6841bade7e7e54943bd49ba84dfc6ed735019e25834e9`](https://stellar.expert/explorer/testnet/tx/4ef1acb2a9feebca8da6841bade7e7e54943bd49ba84dfc6ed735019e25834e9) ledger 6256771 — policy spent 760, entries 760
- **batch 20 x 1 base unit (780/815)** → SUCCESS — tx [`32f64da706890847b117d91fbe80267aa07f140ed0d70fc4341a7fa56c24dc0f`](https://stellar.expert/explorer/testnet/tx/32f64da706890847b117d91fbe80267aa07f140ed0d70fc4341a7fa56c24dc0f) ledger 6256772 — policy spent 780, entries 780
- **batch 20 x 1 base unit (800/815)** → SUCCESS — tx [`264f561391498c14aa6a60f37728bd1d477f47c4e87d6b324af18a8045c8033d`](https://stellar.expert/explorer/testnet/tx/264f561391498c14aa6a60f37728bd1d477f47c4e87d6b324af18a8045c8033d) ledger 6256773 — policy spent 800, entries 800
- **batch 15 x 1 base unit (815/815)** → SUCCESS — tx [`9c43e5b2188305bcd9ec050432732e6b8994d5c797c298dcbc3e86dc507722f0`](https://stellar.expert/explorer/testnet/tx/9c43e5b2188305bcd9ec050432732e6b8994d5c797c298dcbc3e86dc507722f0) ledger 6256774 — policy spent 815, entries 815
- **816th transfer (1 base unit)** → REJECTED_SIM — Error(Auth, InvalidAction) — policy spent 815, entries 815
- Note: history_entries=815 cached_total_spent=815
- Note: cap holds, but note the DoS: agent cannot spend at all until entries roll out of the window

- Note: cap was 10,000 AUSD, so the 816th rejection is history capacity, not
  the spending cap (total spent: 815 base units). The 816th transfer was
  rejected in simulation as `Error(Auth, InvalidAction)`; a follow-up probe
  simulation read the inner diagnostic error directly: `enforce`/`__check_auth`
  failed with contract error **3224 (HistoryCapacityExceeded)**.
- Note: 41 batch transactions (40×20 + 1×15 transfers of 1 base unit),
  ledgers 6256734–6256774, wall-clock ~3m41s. Fee payer spent 9.95 XLM
  (testnet) across both attempts including deploys/funding and one failed
  batch (next note).
- Note: first attempt with batch size 25 failed on-chain — tx
  [`fcac538dc6cc145fec810fd702c0133dbcedd296f633bbb9ca147bec95bfdf10`](https://stellar.expert/explorer/testnet/tx/fcac538dc6cc145fec810fd702c0133dbcedd296f633bbb9ca147bec95bfdf10)
  ledger 6256728, fee 0.009728 XLM, `invokeHostFunctionResourceLimitExceeded`:
  total events size 16628 > 16384 network maximum. Each capped transfer emits
  ~665 bytes of events, so batch 20 stays under the limit. Simulation had
  passed; the limit only bit at apply time.
- Note (DoS reading): with `period_ledgers=17280` (~1 day), filling the
  history bricks the agent for any positive transfer until entries roll out
  of the window (first entry at ledger 6256734 rolls out around ledger
  6274014). Cost to trigger on testnet: ~9.95 XLM in fees and 815 base units
  of token. The cap itself was never bypassed.

