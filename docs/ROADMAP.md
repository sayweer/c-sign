# Roadmap

Everything in the first phase runs on Stellar **testnet**. No checkpoint depends on mainnet, on an institution, or on an external maintainer's approval.

## Done

- Design comment on [#1928](https://github.com/stellar/stellar-protocol/issues/1928#issuecomment-5823338114) and dedicated issue [#2027](https://github.com/stellar/stellar-protocol/issues/2027), as SDF asked; testnet results posted there, then the SEP discussion [#2045](https://github.com/stellar/stellar-protocol/discussions/2045) opened.
- Draft SEP "Signed Messages for Contract Accounts" ([SPEC.md](SPEC.md)) following the SEP template, and the separate SEP-43 proposal ([SEP-43-CHANGE.md](SEP-43-CHANGE.md)); version 0.0.3 after a [threat model](THREAT-MODEL.md) and a fix to the verifier check.
- Reference verifier: one function, no admin, no storage, message as a map; 5 unit tests; reproducible Wasm with a pinned hash checked in CI.
- Two instances of the reference verifier on testnet plus the two experiment fixtures, from an idempotent script ([README](../README.md#testnet-deployments), [deployments/testnet.json](../deployments/testnet.json)).
- TypeScript library `packages/c-sign`: message encoding, entry building, `verifySignIn` and `verifyMessage` with the three-state decision, the wallet-side checks, OpenZeppelin Ed25519 signing for stellar-accounts 0.7.x and 0.8.0, passkey-kit signing for 0.14 and 0.20; follows SPEC v0.0.4 and passes every test vector; 79 offline unit tests in CI.
- Testnet experiments 1 to 4 and the latency check, recorded with transaction links in [EXPERIMENTS.md](EXPERIMENTS.md). The go/no-go gate passed: a signature submitted on-chain fails and leaves the nonce unused.
- Experiments for a 2-of-3 threshold-policy account (T1 to T3), a minimal Ed25519 account ([fixture](../experiments/contracts/ed25519-account), M1 and M2), size limits (S1, S2) and an OpenZeppelin stellar-accounts 0.8.0 account (O1 to O3). passkey-kit 0.14 and 0.20 wallets with a software authenticator ([K1 to K10](EXPERIMENTS-PASSKEY-KIT.md)).
- Offline test vectors in [vectors/c-sign-v1.json](../vectors/c-sign-v1.json): message encoding, entries and signature payloads, OpenZeppelin signing, the checks of SPEC §6 and the wallet's `domain`, following SPEC v0.0.4; cross-checked against the Rust XDR implementation.
- Passkey sign-in demo, live at [c-sign-demo.vercel.app](https://c-sign-demo.vercel.app) ([source](../apps/demo)), with a verification inspector and the key-rotation scene; its wallet flow is tested end to end on testnet with a software passkey.

- Integration layer (library 0.3.0, on npm as [`stellar-c-sign`](https://www.npmjs.com/package/stellar-c-sign)): `MemoryNonceStore` and `createSignInMessage` for relying parties, `createMessageEntry`, browser and edge support without polyfills, stellar-sdk 17 with entries and keys accepted from 16 or 17 ([kit-compat](../packages/kit-compat) runs passkey-kit 0.14 and 0.20 on 16), `G…` accounts through the same `verifySignIn` with SEP-53, `simulateAuthorizedCall` to check a recovery key without submitting (K11 to K13), and a [quickstart](../examples/quickstart) that signs in a smart account and a `G…` key on testnet.
- Testnet conformance in CI: the experiments run every week ([testnet.yml](../.github/workflows/testnet.yml)); the latency check passes (median 639 ms).
- A mainnet deployment script for the reference verifier ([deploy-mainnet.sh](../scripts/deploy-mainnet.sh)), not run yet.

- SEP-43 proposal rebased on the 1.3.0 draft ([#2081](https://github.com/stellar/stellar-protocol/pull/2081)), which adds contract accounts and leaves `signMessage` undefined for them.

Still open from phase 1: the x402 adapter, the two-origin demo and its walkthrough video, the kit or SDK pull request, and the SEP pull request.

## Phase 1: first 30 days

### Week 1: testnet evidence (go/no-go)

- Deploy two instances of the reference verifier (to show there is no canonical one), extend their TTL, publish ids in the README. A one-command script redeploys after testnet resets.
- Accounts: OpenZeppelin smart account with one ed25519 signer, OpenZeppelin 2-of-3 with a threshold policy, and a minimal ed25519 account.
- Experiments, each recorded with transaction hashes:
  1. **Valid signature** verifies as `valid` for each account type.
  2. **On-chain submission** of a signature fails, the account's nonce is not consumed, and the signature still verifies. The same experiment with a non-reverting verifier shows the nonce being burned.
  3. **Hash pinning**: a fake verifier that returns the success code without calling `require_auth` is accepted without pinning and rejected with it.
  4. **Negative cases** are `invalid`: removed signer, wrong domain, tampered message, expired signature, reused nonce, extra sub-invocation, V1 credentials.
  5. **Size limit**: the largest statement a policy-enabled OpenZeppelin account accepts.
- **Gate:** if experiment 2 fails (the nonce is consumed), work stops and the design is revisited.

### Week 2: TypeScript library

- `verifyMessage`: structural checks, invocation rebuild, verifier hash pinning, enforcing simulation and the three-state decision (`valid` / `invalid` / `inconclusive`).
- `buildMessageEntry` and signing helpers for OpenZeppelin smart accounts and simple ed25519 accounts; SEP-53 for `G…` accounts.
- A thin adapter with the shape x402's sign-in-with-x expects: `({ address, message, signature }) => Promise<boolean>`.

### Week 3: conformance and demo

- Conformance suite in CI against testnet with the positive and negative vectors above.
- Two-origin demo: a signer page and an independent verifier service on different origins. Core scene: sign, verify, remove the signer, verify again (`valid` then `invalid`).

### Week 4: specification and ecosystem

- Update the draft SEP with measured limits and test vectors; open the SEP pull request once the discussion is settled.
- Design comments on Stellar Wallets Kit #95 and #112; at least one pull request to a kit or SDK repository.

## Phase 1 is done when

1. Two instances of the reference verifier are deployed on testnet, their executable hash equals `contracts/verifier/WASM_HASH`, and their ids and TTL are in the README.
2. A TypeScript library with `verifyMessage` and signing helpers is in this repository, with unit tests and testnet integration tests.
3. The experiments above are recorded with transaction hashes, including the on-chain submission that leaves the nonce unconsumed.
4. Verification of a contract-account signature completes in under 2 seconds against the public testnet RPC (median of 20 runs).
5. The draft SEP includes measured limits and test vectors.
6. The two-origin demo runs on testnet with a short walkthrough video.

Maintainer replies, merged pull requests, SEP acceptance and mainnet are not part of phase 1; each depends on an external actor.

## Biggest risk

Signing differs by account type: OpenZeppelin accounts sign a digest that commits to `context_rule_ids` and whose format changed in stellar-accounts 0.8.0, so the signer has to know the account's version; other accounts sign the raw payload, and kits expose `signAuthEntry` differently. The SEP standardizes only the entry shape and its verification, and verification by simulation is independent of those formats. Delegated signers are out of phase 1.

## After phase 1

- **Consumer layer:** CAIP-122 `stellar` profile, an x402 sign-in-with-x verifier for Stellar, server middleware, an off-chain approval example.
- **Protocol 31:** V3 credentials ([CAP-90](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0090.md)) in the SEP and the library once the CAP is final.
- **Standard and distribution:** SEP-43 pull request, wallet display guidance, a wallet-side reference implementation, a Stellar Wallets Kit module, counterfactual (not yet deployed) accounts.
- **Mainnet:** instances on mainnet, a small audit, wallet and kit integrations, usage metrics.

SEP acceptance is an undated external event and is not a condition of any phase.
