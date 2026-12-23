<div align="center">

<img src="apps/demo/public/favicon.svg" width="72" height="72" alt="C-Sign logo">

# C-Sign

**Signed messages for Stellar contract accounts.**<br>
No transaction. No fee. The account's own rules decide.

[![CI](https://github.com/sayweer/c-sign/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sayweer/c-sign/actions/workflows/ci.yml)
[![Testnet conformance](https://github.com/sayweer/c-sign/actions/workflows/testnet.yml/badge.svg?branch=main)](https://github.com/sayweer/c-sign/actions/workflows/testnet.yml)
[![npm](https://img.shields.io/npm/v/stellar-c-sign?label=npm&color=0b7a55)](https://www.npmjs.com/package/stellar-c-sign)
[![Spec](https://img.shields.io/badge/draft%20SEP-v0.0.3-0b7a55)](docs/SPEC.md)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

[Live demo](https://c-sign-demo.vercel.app) · [Specification](docs/SPEC.md) · [Library docs](packages/c-sign/README.md) · [Quickstart](examples/quickstart) · [Next.js example](examples/nextjs) · [SEP discussion](https://github.com/stellar/stellar-protocol/discussions/2045)

</div>

---

C-Sign lets a Stellar contract account (a `C…` address: a passkey wallet, a multisig account, an agent wallet with spending policies) sign a human-readable message. Anyone can verify that signature against the account's **current** on-chain rules.

This repository contains:

- a **draft SEP**, the counterpart of [SEP-53](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0053.md) for contract accounts,
- a **reference verifier**, a Soroban contract with one function, no admin and no storage,
- a **TypeScript library**, [`stellar-c-sign`](https://www.npmjs.com/package/stellar-c-sign), for servers, applications and wallets.

> [!IMPORTANT]
> The specification is a draft, the verifier is deployed on **testnet only**, and the code has **not been audited**.

## Why

A `G…` account has one key, so checking its signature is simple. A contract account has no single key: its `__check_auth` code decides who may act, with which threshold and under which policy. SEP-53 does not cover these accounts, and SEP-43 leaves `signMessage` undefined for them. Wallets today either return an error or invent their own format, which checks one public key and ignores the account's rules. A key that was removed yesterday still produces a "valid" signature.

| | Signs any text | Checks the account's current rules | Works without a server key | Verifiable by third parties |
|---|:-:|:-:|:-:|:-:|
| SEP-53 | ✅ | ❌ key only | ✅ | ✅ |
| SEP-45 | ❌ web session | ✅ | ❌ | ❌ |
| Ad-hoc WebAuthn formats | ✅ | ❌ key only | ✅ | inconsistent |
| **C-Sign** | ✅ | ✅ | ✅ | ✅ |

Existing contract accounts work without an upgrade, because the rules they already enforce on-chain are the ones that decide.

## How it works

```mermaid
sequenceDiagram
    participant S as Relying party
    participant W as Wallet
    participant R as Stellar RPC
    S->>W: Statement and one-time nonce
    Note over W: Sets the domain from the requesting origin,<br/>shows the message, signs the entry
    W->>S: Signed authorization entry for verify_message(account, msg)
    S->>R: Does the verifier run the reference Wasm?
    S->>R: simulateTransaction (authMode: enforce)
    Note over R: Runs the account's own __check_auth
    R->>S: AuthOk or rejection
    Note over S: valid, invalid or inconclusive
```

1. **Request.** The relying party gives a statement and a one-time nonce. The wallet fills in the domain from the requesting origin, so one site cannot obtain a signature addressed to another.
2. **Sign.** The account authorizes exactly one call, `verify_message(account, msg)`, on an instance of the reference verifier. The wallet shows the message decoded from that entry.
3. **Verify.** The relying party rebuilds the expected call, checks the verifier's Wasm hash and simulates the call in enforcing mode. Nothing is submitted.

**The verifier never succeeds.** It calls `account.require_auth()` and then always fails with the reserved error `AuthOk`. If someone submits a signature on-chain, the transaction fails, the host rolls the nonce back and the signature stays verifiable.

**There is no canonical verifier address.** Anyone can deploy the reference Wasm. An instance is trusted only if its hash matches the published one.

## Quickstart

```sh
npm install stellar-c-sign
```

On the server, issue a challenge and verify what comes back:

```ts
import { MemoryNonceStore, createSignInMessage, verifySignIn, TESTNET } from "stellar-c-sign";

const nonces = new MemoryNonceStore();
const DOMAIN = "example.com"; // from your configuration, never from the request

// GET /challenge: the message the wallet signs
export const challenge = () =>
  createSignInMessage({ domain: DOMAIN, statement: "Sign in to Example", ...nonces.issue() });

// POST /verify: the signature the wallet returns
export const verify = (signature: string) =>
  verifySignIn({
    signature,
    rpcUrl: TESTNET.rpcUrl,
    networkPassphrase: TESTNET.networkPassphrase,
    domain: DOMAIN,
    nonces,
  });
```

In the application, turn the challenge into an unsigned entry for the wallet:

```ts
import { createMessageEntry, TESTNET, type SignedMessage } from "stellar-c-sign";

export const request = (account: string, message: SignedMessage) =>
  createMessageEntry({
    verifierId: TESTNET.verifierInstances[0], // any instance running the reference Wasm
    account,                                  // the user's C… address
    message,                                  // from GET /challenge
    rpcUrl: TESTNET.rpcUrl,
  });
```

`verifySignIn` never throws. It returns a `status` and the outcome of every check in `steps`:

| Status | Meaning | What to do |
|---|---|---|
| `valid` | The account's current rules accept this message | Sign the user in |
| `invalid` | A check failed, or the account rejected the signature | Refuse |
| `inconclusive` | The check could not be completed, for example after an RPC failure | Refuse; retrying is fine |

To see the whole flow on testnet, run [examples/quickstart](examples/quickstart): a server and a terminal wallet that creates a smart account and signs in. [examples/nextjs](examples/nextjs) does the server side in Next.js route handlers, with a session cookie. The [library documentation](packages/c-sign/README.md) covers wallet integration, shared nonce stores and recovery-key checks.

## Supported accounts

| Account | How it signs | Tested with |
|---|---|---|
| OpenZeppelin smart account, Ed25519 signers | `signOzMessageWithEd25519` | stellar-accounts 0.8.0 (one signer) and earlier (one signer, 2-of-3) |
| OpenZeppelin smart account, passkey | `signAuthEntry` of [smart-account-kit](https://github.com/stellar/smart-account-kit) | smart-account-kit 0.8.0, in the demo |
| [passkey-kit](https://github.com/stellar/passkey-kit) wallet | `signMessageWithPasskeyKit`, `signPasskeyKitMessageWithEd25519` | passkey-kit 0.14 and 0.20 |
| Other contract accounts | `entrySignaturePayload` and `withSignature` | a minimal Ed25519 account |
| Classic `G…` account | SEP-53 over `signInText`, through the same `verifySignIn` | an Ed25519 keypair |

The library runs in Node.js 22.12 or newer, browsers and edge runtimes, and works in applications on stellar-sdk 16 or 17.

## Evidence

The experiments run against the live testnet every week in CI, with fresh accounts and transaction links: [25 for the protocol](docs/EXPERIMENTS.md) and [13 for passkey-kit wallets](docs/EXPERIMENTS-PASSKEY-KIT.md).

- **No side effects.** A valid signature submitted on-chain fails, leaves the nonce unused and still verifies afterwards.
- **Current rules decide.** After a key rotation or a higher threshold, the old signature stops verifying.
- **Forgery is caught.** A fake verifier can fool a relying party that does not check the Wasm hash. With the check, it is rejected.
- **Misuse is rejected.** Tampered messages, other domains, other accounts, expired signatures and replayed nonces are all `invalid`.
- **It is fast.** Median verification takes about half a second against the public testnet RPC.

Building another implementation? [vectors/c-sign-v1.json](vectors/c-sign-v1.json) has deterministic, language-neutral test vectors for encoding, signing and verification.

## Reference verifier

```
Wasm hash  2a5004a7736327a994d449af03ae7c5eea481da2d2d3191222dc7b4934a4c299
```

The contract never reads the message, so new optional message fields do not change the Wasm or its hash. The build is reproducible and CI checks the [pinned hash](contracts/verifier/WASM_HASH) on every push.

### Testnet deployments

Two independent instances of the same Wasm, to show that neither is canonical:

| Instance | Contract |
|---|---|
| A | [`CCL5EDN2VGJYHY4BAF2ZXBE7LWP6QJ3TNZ64FLYUCQPRHRUOLIWHNFD5`](https://stellar.expert/explorer/testnet/contract/CCL5EDN2VGJYHY4BAF2ZXBE7LWP6QJ3TNZ64FLYUCQPRHRUOLIWHNFD5) |
| B | [`CDWCB2Z3JID4BFBMBCEWHUAGEALI6X3V6J2AWQ7O54XP643XOIPPXKJS`](https://stellar.expert/explorer/testnet/contract/CDWCB2Z3JID4BFBMBCEWHUAGEALI6X3V6J2AWQ7O54XP643XOIPPXKJS) |

[deployments/testnet.json](deployments/testnet.json) also lists the deliberately broken verifiers used in the experiments; never trust those. `scripts/deploy-testnet.sh` redeploys after a testnet reset.

**Mainnet:** not deployed yet. [`scripts/deploy-mainnet.sh`](scripts/deploy-mainnet.sh) is ready: it checks the built and the deployed hashes and asks for confirmation before spending XLM.

## Security

Read the [threat model](docs/THREAT-MODEL.md) before relying on C-Sign. The main points:

- **Validity is not permanent.** As with ERC-1271, a signature stops verifying after the account's signers or policies change. It also expires, at most about 180 days after signing on current network settings.
- **`valid` does not name the signer.** Any key the account's rules allow to call the verifier can sign messages as the account, including a session key.
- **A signature is a bearer credential.** Anyone who holds it can verify it. The domain and the one-time nonce protect sign-in, so check both.
- **Verification trusts the RPC** that runs the simulation, as ERC-1271 trusts `eth_call`. Use your own RPC or cross-check two providers.
- **Not supported yet:** accounts that are not deployed, delegated signers, and accounts whose rules do not cover a call to the verifier.

## Documentation

| Document | Contents |
|---|---|
| [Overview](docs/OVERVIEW.md) ([PDF](C-Sign-Overview.pdf)) | The problem, the design and the state of the project. Start here |
| [Specification](docs/SPEC.md) | Draft SEP: "Signed Messages for Contract Accounts" |
| [SEP-43 change](docs/SEP-43-CHANGE.md) | Proposed `signMessage` behavior for `C…` addresses |
| [Threat model](docs/THREAT-MODEL.md) | Trust assumptions, threats and the tests that cover them |
| [Library](packages/c-sign/README.md) | Guide for servers, applications and wallets, and the [changelog](packages/c-sign/CHANGELOG.md) |
| [Demo](apps/demo/README.md) | Run or deploy the passkey demo |
| [Roadmap](docs/ROADMAP.md) | What is done and what comes next |

## Development

```
contracts/verifier/     reference verifier (Rust) and its pinned Wasm hash
packages/c-sign/        TypeScript library, testnet experiments, vector generator
packages/kit-compat/    compatibility tests with passkey-kit on stellar-sdk 16
apps/demo/              passkey sign-in demo (Vite, React, Vercel functions)
examples/quickstart/    sign-in on testnet, end to end
examples/nextjs/        the same sign-in in Next.js route handlers, with a session
experiments/contracts/  contracts used only in the experiments
vectors/                test vectors
deployments/, scripts/  deployed ids and deployment scripts
```

**Library** (Node.js 22.12 or newer, pnpm):

```sh
pnpm install
pnpm --filter stellar-c-sign build          # the other packages import the built library
pnpm test                                   # unit tests, offline
pnpm --filter stellar-c-sign test:browser   # the bundled library in headless Chrome
pnpm e2e                                    # testnet experiments, rewrites docs/EXPERIMENTS.md
pnpm vectors                                # regenerates vectors/c-sign-v1.json
```

**Verifier** (rustc 1.96.1 from `rust-toolchain.toml`, stellar-cli 27.0.0; both are part of the pinned hash):

```sh
cargo test --locked
stellar contract build --locked
stellar contract info hash --wasm target/wasm32v1-none/release/sep53c_verifier.wasm   # must equal contracts/verifier/WASM_HASH
```

## Contributing

Feedback from wallet, application and smart-account developers is the most useful contribution right now.

- **The design or the specification:** comment on [stellar-protocol#2045](https://github.com/stellar/stellar-protocol/discussions/2045).
- **The library, the verifier or the demo:** [open an issue](https://github.com/sayweer/c-sign/issues). Pull requests are welcome; please run the tests above first.

## License

[Apache-2.0](LICENSE)
