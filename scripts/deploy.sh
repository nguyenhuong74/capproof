#!/usr/bin/env bash
# CapProof testnet deployment (OpenZeppelin Stellar Contracts v0.8.0
# "Agent Wallet (testnet)" walkthrough). Testnet only, throwaway keys only.
#
# Prereqs: stellar CLI >= 25.2.0, Rust + wasm32v1-none, keys feepayer
# (funded), agent, owner, merchant (funded) in the stellar CLI identity store,
# and the four WASMs built (see README). Set WASM_DIR to the release dir.
set -euo pipefail

R="${WASM_DIR:?set WASM_DIR to the dir containing the built .wasm files}"
CAP="${SPENDING_LIMIT:-500000000}"        # 50 AUSD (7 decimals)
PERIOD="${PERIOD_LEDGERS:-17280}"          # ~1 day
VALID="${VALID_FOR_LEDGERS:-120960}"       # ~7 days

stellar network use "${NETWORK:-testnet}"
stellar keys use feepayer

stellar contract deploy --alias ed25519_verifier --wasm "$R/multisig_ed25519_verifier_example.wasm"
stellar contract deploy --alias spending_limit   --wasm "$R/multisig_spending_limit_policy_example.wasm"
stellar contract deploy --alias ausd --wasm "$R/fungible_pausable_example.wasm" -- \
  --name "Agent USD" --symbol AUSD --owner feepayer --initial_supply 1000000000000

hexpub() { python3 -c "import base64,sys;print(base64.b32decode(sys.argv[1])[1:33].hex())" "$(stellar keys public-key "$1")"; }

stellar contract deploy --alias agent_wallet --wasm "$R/agent_account_example.wasm" -- \
  --owner "{\"External\": [\"$(stellar contract alias show ed25519_verifier)\", \"$(hexpub owner)\"]}" \
  --agent "{\"External\": [\"$(stellar contract alias show ed25519_verifier)\", \"$(hexpub agent)\"]}" \
  --token "$(stellar contract alias show ausd)" \
  --spending_limit_policy "$(stellar contract alias show spending_limit)" \
  --spending_limit "$CAP" \
  --period_ledgers "$PERIOD" \
  --valid_for_ledgers "$VALID"

# Fund the wallet with 100 AUSD (cap is 50 per period).
stellar contract invoke --id ausd --source feepayer -- transfer \
  --from feepayer --to "$(stellar contract alias show agent_wallet)" --amount 1000000000

echo "ed25519_verifier=$(stellar contract alias show ed25519_verifier)"
echo "spending_limit=$(stellar contract alias show spending_limit)"
echo "ausd=$(stellar contract alias show ausd)"
echo "agent_wallet=$(stellar contract alias show agent_wallet)"
