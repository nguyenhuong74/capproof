//! CapProof batcher: an attacker-controlled helper contract.
//!
//! A Soroban transaction contains exactly one host-function operation, so
//! "two transfers in one transaction" (attack scenario 9) has to go through
//! a contract that performs both `transfer` sub-invocations inside a single
//! operation. Both sub-invocations require authorization from `from` (the
//! capped smart account), so the spending-limit policy is enforced for each
//! context. If the policy only looked at each transfer in isolation, two
//! under-cap transfers summing over the cap would slip through.
//!
//! `batch_transfers` repeats the same trick N times; it exists for the
//! history-exhaustion scenario (8), where filling 815 history entries one
//! transaction at a time is slow and fee-heavy.
#![no_std]
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env, IntoVal, Vec};

#[contract]
pub struct Batcher;

#[contractimpl]
impl Batcher {
    /// Two `transfer(from, to, amount)` sub-invocations in one operation.
    pub fn two_transfers(
        e: Env,
        token: Address,
        from: Address,
        to: Address,
        amount1: i128,
        amount2: i128,
    ) {
        for amount in [amount1, amount2] {
            let args: Vec<soroban_sdk::Val> = Vec::from_array(
                &e,
                [
                    from.clone().into_val(&e),
                    to.clone().into_val(&e),
                    amount.into_val(&e),
                ],
            );
            e.invoke_contract::<()>(&token, &symbol_short!("transfer"), args);
        }
    }

    /// `count` identical `transfer(from, to, amount)` sub-invocations.
    pub fn batch_transfers(
        e: Env,
        token: Address,
        from: Address,
        to: Address,
        amount: i128,
        count: u32,
    ) {
        for _ in 0..count {
            let args: Vec<soroban_sdk::Val> = Vec::from_array(
                &e,
                [
                    from.clone().into_val(&e),
                    to.clone().into_val(&e),
                    amount.into_val(&e),
                ],
            );
            e.invoke_contract::<()>(&token, &symbol_short!("transfer"), args);
        }
    }
}
