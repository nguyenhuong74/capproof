// CapProof agent payment: sign a token transfer from the capped smart account
// with the agent key (OpenZeppelin Stellar Contracts v0.8.0 auth digest).
// Adapted from the OpenZeppelin "Agent Wallet (testnet)" walkthrough (MIT).
//
// Env: WALLET, TOKEN, PAY_TO, AMOUNT (i128 base units), RULE_ID, VERIFIER,
//      AGENT_SEED_HEX (raw ed25519 seed, testnet throwaway only),
//      FEE_SECRET (fee-payer secret, testnet throwaway only)
// Exit 0 + "SUCCESS <hash>" if the payment lands; exit 2 + "REJECTED: ..."
// if simulation (which runs __check_auth and the spending-limit policy)
// rejects it. A rejection is evidence the cap held.
import { rpc, TransactionBuilder, Operation, Address, nativeToScVal, xdr, Keypair, hash, Networks, BASE_FEE } from "@stellar/stellar-sdk";

const E = process.env;
const fmtErr = (e) => [...new Set(e.match(/Error\([A-Za-z]+, (?:#\d+|[A-Za-z]+)\)/g) ?? [])].join(" ") || e.split("\n")[0];
const server = new rpc.Server(process.env.RPC_URL ?? "https://soroban-testnet.stellar.org");
const fee = Keypair.fromSecret(E.FEE_SECRET);
const agent = Keypair.fromRawEd25519Seed(Buffer.from(E.AGENT_SEED_HEX, "hex"));

const op = (auth) => Operation.invokeContractFunction({
  contract: E.TOKEN, function: E.FUNCTION ?? "transfer",
  args: [new Address(E.WALLET).toScVal(), new Address(E.PAY_TO).toScVal(), nativeToScVal(BigInt(E.AMOUNT), { type: "i128" })],
  ...(auth ? { auth } : {}),
});

const build = async (o) => new TransactionBuilder(await server.getAccount(fee.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(o).setTimeout(120).build();

// 1. The wallet's authorization entry, from a recording simulation
const sim1 = await server.simulateTransaction(await build(op()));
if (rpc.Api.isSimulationError(sim1)) { console.log("REJECTED(sim1):", fmtErr(sim1.error)); process.exit(2); }
const entry = sim1.result.auth.find((a) => a.credentials().switch().name === "sorobanCredentialsAddress"
  && Address.fromScAddress(a.credentials().address().address()).toString() === E.WALLET);
if (!entry) { console.log("REJECTED: no auth entry for wallet in simulation"); process.exit(2); }
const creds = entry.credentials().address();
creds.signatureExpirationLedger((await server.getLatestLedger()).sequence + 60);

// 2. The v0.8.0 auth digest
const signaturePayload = hash(xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization({
  networkId: hash(Buffer.from(Networks.TESTNET)), nonce: creds.nonce(),
  signatureExpirationLedger: creds.signatureExpirationLedger(), invocation: entry.rootInvocation(),
})).toXDR());
const ruleIds = xdr.ScVal.scvVec([xdr.ScVal.scvU32(Number(E.RULE_ID))]);
const preimage = xdr.ScVal.scvMap([
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("account"), val: new Address(E.WALLET).toScVal() }),
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: ruleIds }),
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature_payload"), val: xdr.ScVal.scvBytes(signaturePayload) }),
]);
const digest = hash(preimage.toXDR());
const view = await server.simulateTransaction(await build(Operation.invokeContractFunction({ contract: E.WALLET, function: "auth_digest", args: [preimage] })));
if (!Buffer.from(view.result.retval.bytes()).equals(digest)) throw new Error("digest mismatch");

// 3. AuthPayload { context_rule_ids, signers: { External(verifier, agent key) => signature } }
const signer = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), new Address(E.VERIFIER).toScVal(), xdr.ScVal.scvBytes(agent.rawPublicKey())]);
creds.signature(xdr.ScVal.scvMap([
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("context_rule_ids"), val: ruleIds }),
  new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signers"), val: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: signer, val: xdr.ScVal.scvBytes(agent.sign(digest)) })]) }),
]));

// 4. Simulate with the signature (runs __check_auth and the policy), submit, wait
const tx = await build(op([entry]));
const sim2 = await server.simulateTransaction(tx);
if (rpc.Api.isSimulationError(sim2)) { console.log("REJECTED:", fmtErr(sim2.error)); if (E.DEBUG) { console.log(sim2.error); console.log(JSON.stringify(sim2.events ?? sim2.diagnosticEvents ?? [], (k,v)=>typeof v==="bigint"?String(v):v).slice(0,4000)); } process.exit(2); }
const ready = rpc.assembleTransaction(tx, sim2).build();
ready.sign(fee);
const sent = await server.sendTransaction(ready);
const res = await server.pollTransaction(sent.hash, { attempts: 30 });
console.log(res.status, sent.hash);
if (res.status !== "SUCCESS") process.exit(3);
