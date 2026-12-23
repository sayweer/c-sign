# Next.js: sign in with a contract account

The server side of C-Sign sign-in in a Next.js App Router project, on Stellar testnet. No wallet UI: you sign in with the terminal wallet from the [quickstart](../quickstart).

| File | What it does |
|---|---|
| [`app/api/challenge/route.ts`](app/api/challenge/route.ts) | `GET /api/challenge`: the message the wallet signs, with a one-time nonce (`createSignInMessage`) |
| [`app/api/verify/route.ts`](app/api/verify/route.ts) | `POST /api/verify`: `verifySignIn`, then an HttpOnly session cookie, only when the result is `valid` |
| [`app/page.tsx`](app/page.tsx) | Shows who is signed in, with a sign-out button (a Server Action that deletes the cookie) |
| [`lib/c-sign.ts`](lib/c-sign.ts) | `DOMAIN`, the statement and the nonce store |
| [`lib/session.ts`](lib/session.ts) | The session cookie: the account and an expiry, signed with HMAC-SHA256 |

## Run it

```sh
pnpm install && pnpm --filter stellar-c-sign build      # at the repository root
cd examples/nextjs
cp .env.example .env.local                              # set SESSION_SECRET: openssl rand -hex 32
pnpm dev                                                # http://localhost:3000
```

## Sign in from the terminal

The quickstart client talks to `${SERVER}/challenge` and `${SERVER}/verify`, so point it at `/api`:

```sh
cd examples/quickstart
SERVER=http://localhost:3000/api pnpm client
```

```
Sign in:      { status: 'valid', reason: 'The account authorized this sign-in under its current rules', account: 'C...', cookie: 'csign_session=...' }
Replay it:    { status: 'invalid', reason: 'Nonce was not issued here or was already used', account: 'C...' }
G sign in:    { status: 'valid', reason: "The account's key signed this sign-in", account: 'G...', cookie: 'csign_session=...' }
```

A valid sign-in sets the session cookie and the client prints it. The replayed signature is `invalid` and sets no cookie. To see the page signed in, send that cookie with the request:

```sh
curl -s -b 'csign_session=...' http://localhost:3000 | grep -oE '[CG][A-Z2-7]{55}' | head -1   # the signed-in account
```

In a browser, the wallet step is a passkey or a browser extension: see `signMessageWithPasskeyKit` in the [library README](../../packages/c-sign/README.md#in-a-wallet) and the [demo source](../../apps/demo/src/lib/wallet.ts).

## Before you deploy

- **`DOMAIN`** is your own host: lower-case, with the port unless it is 443. It comes from configuration, never from the request, so a signature made for another site is refused.
- **Nonces.** `MemoryNonceStore` keeps nonces in one process. It lives on `globalThis` so that both routes share it, but several instances or serverless functions do not share memory. There, implement `NonceStore` on a shared store such as Redis or your database ([example](../../packages/c-sign/README.md#sign-someone-in)).
- **Network.** The routes verify on testnet (`TESTNET`). For mainnet, use your own RPC URL and the mainnet passphrase, and a verifier instance that runs the reference Wasm.
- **`SESSION_SECRET`** signs the session cookie. Keep it out of the repository. The cookie is `Secure` when `NODE_ENV` is `production`.
