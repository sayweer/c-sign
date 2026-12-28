import { afterEach, describe, expect, it, vi } from "vitest";
import { Address, Keypair, Networks, StrKey, rpc, xdr } from "@stellar/stellar-sdk";
import {
  buildMessageEntry,
  createSignInMessage,
  MemoryNonceStore,
  encodeEntry,
  messageToScVal,
  REFERENCE_WASM_HASH,
  verifyMessage,
  verifySignIn,
  withSignature,
  type NonceStore,
  type SignedMessage,
} from "../src/index.js";
import { asV1, contractErrorEvent, instanceData, withCall, withCredentialAddress, withExtraKey, withRoot } from "./helpers.js";

// Structural rules are checked before any network call, so these tests run offline.
const rpcUrl = "http://127.0.0.1:1"; // unreachable on purpose
const networkPassphrase = Networks.TESTNET;
const verifierId = "CCL5EDN2VGJYHY4BAF2ZXBE7LWP6QJ3TNZ64FLYUCQPRHRUOLIWHNFD5";
const account = StrKey.encodeContract(Buffer.alloc(32, 7));
const now = 1_790_000_000;
const message: SignedMessage = { version: "1", domain: "demo.c-sign.dev", statement: "Sign in", nonce: "abcDEF123456", issuedAt: now };

const entry = () => buildMessageEntry({ verifierId, account, message, expirationLedger: 1000 });
const verify = (e: xdr.SorobanAuthorizationEntry | string, extra = {}) =>
  verifyMessage({
    signature: typeof e === "string" ? e : encodeEntry(e),
    rpcUrl,
    allowHttp: true,
    networkPassphrase,
    domain: "demo.c-sign.dev",
    now,
    ...extra,
  });

const signIn = (nonces: Partial<NonceStore>) =>
  verifySignIn({
    signature: encodeEntry(entry()),
    rpcUrl,
    allowHttp: true,
    networkPassphrase,
    domain: "demo.c-sign.dev",
    now,
    nonces: { issuedAt: () => now, consume: () => true, ...nonces },
  });

const stepStatus = (r: Awaited<ReturnType<typeof verify>>, id: string) => r.steps.find((s) => s.id === id)?.status;

describe("verifyMessage, offline rules", () => {
  it("rejects malformed XDR", async () => {
    const r = await verify("not-xdr");
    expect(r.status).toBe("invalid");
    expect(stepStatus(r, "decode")).toBe("fail");
  });

  it("applies the size limits before decoding", async () => {
    const tooLong = await verify("A".repeat(87388));
    expect(tooLong.reason).toMatch(/longer than 87384/);
    const tooLarge = await verify(Buffer.alloc(65537).toString("base64"));
    expect(tooLarge.reason).toMatch(/larger than 65536/);
    expect(stepStatus(tooLarge, "decode")).toBe("fail");
  });

  it("decodes an entry with several post-quantum signatures", async () => {
    // Five ML-DSA-87 passkeys take about 38 500 bytes of the entry.
    const r = await verify(encodeEntry(withSignature(entry(), xdr.ScVal.scvBytes(new Uint8Array(38_500)))));
    expect(stepStatus(r, "decode")).toBe("pass");
  });

  it("rejects a call to another function", async () => {
    const e = withCall(entry(), () => ({ functionName: "transfer" }));
    expect((await verify(e)).reason).toMatch(/not verify_message/);
  });

  it("rejects sub-invocations", async () => {
    const e = withRoot(entry(), { subInvocations: [entry().rootInvocation] });
    expect((await verify(e)).reason).toMatch(/sub-invocations/);
  });

  it("rejects V1 credentials", async () => {
    const e = asV1(entry());
    const r = await verify(e);
    expect(r.status).toBe("invalid");
    expect(stepStatus(r, "credentials")).toBe("fail");
  });

  it("rejects credentials for another account", async () => {
    const e = withCredentialAddress(entry(), StrKey.encodeContract(Buffer.alloc(32, 9)));
    expect((await verify(e)).reason).toMatch(/differs from the account/);
  });

  it("rejects an unexpected signer", async () => {
    const r = await verify(entry(), { address: StrKey.encodeContract(Buffer.alloc(32, 1)) });
    expect(r.reason).toMatch(/expected/);
  });

  it("rejects G accounts", async () => {
    const g = Keypair.random().publicKey();
    const e = buildMessageEntry({ verifierId, account: g, message, expirationLedger: 1000 });
    expect((await verify(e)).reason).toMatch(/SEP-53/);
  });

  it("rejects a message with unknown keys", async () => {
    const msg = withExtraKey(messageToScVal(message), "zzz");
    const e = withCall(entry(), () => ({ args: [Address.fromString(account).toScVal(), msg] }));
    const r = await verify(e);
    expect(stepStatus(r, "message")).toBe("fail");
  });

  it("rejects another domain", async () => {
    const r = await verify(entry(), { domain: "evil.example" });
    expect(r.status).toBe("invalid");
    expect(stepStatus(r, "domain")).toBe("fail");
  });

  it("rejects stale or replayed sign-ins, measuring age from when the nonce was issued", async () => {
    const stale = await signIn({ issuedAt: () => now - 301 });
    expect(stale.reason).toMatch(/issued 301s ago/);
    const replay = await signIn({ issuedAt: () => undefined });
    expect(replay.reason).toMatch(/not issued here/);
    expect(replay.status).toBe("invalid");
  });

  it("makes a failing nonce store inconclusive instead of throwing", async () => {
    const r = await signIn({ issuedAt: () => Promise.reject(new Error("store down")) });
    expect(r.status).toBe("inconclusive");
    expect(stepStatus(r, "freshness")).toBe("error");
  });

  it("fails closed when a JavaScript caller omits domain", async () => {
    const r = await verify(entry(), { domain: undefined });
    expect(r.status).toBe("invalid");
    expect(stepStatus(r, "domain")).toBe("fail");
  });

  it("does not consume the nonce when the RPC is unavailable", async () => {
    const consume = vi.fn(() => true);
    const r = await signIn({ consume });
    expect(r.status).toBe("inconclusive");
    expect(consume).not.toHaveBeenCalled();
  });

  it("caps clock skew at 60 s whatever the caller asks for", async () => {
    const r = await verify(entry(), { now: now - 61, clockSkewSeconds: 3600 });
    expect(r.reason).toMatch(/in the future/);
  });

  it("reports RPC failure as inconclusive, never invalid", async () => {
    const r = await verify(entry());
    expect(r.status).toBe("inconclusive");
    expect(stepStatus(r, "network")).toBe("error");
    expect(r.steps.map((s) => s.id)).toEqual([
      "decode", "shape", "credentials", "rebuild", "message", "domain", "freshness", "network", "expiration", "pin", "check_auth", "consume",
    ]);
  });

  it("refuses a plain http RPC without the opt-in, as inconclusive", async () => {
    const r = await verify(entry(), { allowHttp: undefined });
    expect(r.status).toBe("inconclusive");
    expect(r.reason).toMatch(/allowHttp/);
  });
});

describe("verifier pin and simulation ledger", () => {
  afterEach(() => vi.restoreAllMocks());

  // An attacker upgrades a fake verifier to the reference Wasm at ledger 900. Behind a load
  // balancer, one node already shows the reference hash while another still simulates the fake,
  // which raises error 1 without asking the account.
  const run = async (n: number, pinnedSince: number | undefined, simulatedAt: number) => {
    const verifierId = StrKey.encodeContract(Buffer.alloc(32, n));
    const proto = rpc.Server.prototype;
    vi.spyOn(proto, "getNetwork").mockResolvedValue({ passphrase: networkPassphrase, protocolVersion: "30" } as never);
    vi.spyOn(proto, "getLatestLedger").mockResolvedValue({ id: "", sequence: 900, protocolVersion: "30", closeTime: String(now) } as never);
    const val = instanceData(verifierId, REFERENCE_WASM_HASH);
    vi.spyOn(proto, "getLedgerEntries").mockResolvedValue({
      latestLedger: 900,
      entries: [{ key: {}, val, lastModifiedLedgerSeq: pinnedSince, liveUntilLedgerSeq: 100_000 }],
    } as never);
    vi.spyOn(proto, "simulateTransaction").mockResolvedValue({
      id: "1", latestLedger: simulatedAt, events: [contractErrorEvent(verifierId, 1)], _parsed: true, error: "HostError: Error(Contract, #1)",
    } as never);
    return verifyMessage({
      signature: encodeEntry(buildMessageEntry({ verifierId, account, message, expirationLedger: 1000 })),
      rpcUrl, allowHttp: true, networkPassphrase, domain: message.domain, now,
    });
  };

  it("is inconclusive when the simulation ran before the verifier had the pinned code", async () => {
    const r = await run(31, 900, 899);
    expect(r.status).toBe("inconclusive");
    expect(stepStatus(r, "check_auth")).toBe("error");
  });

  it("applies to a cached pin as well", async () => {
    expect((await run(32, 900, 900)).status).toBe("valid");
    expect((await run(32, 900, 899)).status).toBe("inconclusive");
  });

  it("accepts a lagging simulation once the verifier already had the pinned code", async () => {
    expect((await run(33, 850, 899)).status).toBe("valid");
  });

  it("is inconclusive when the RPC does not say since when the instance has its code", async () => {
    const r = await run(34, undefined, 900);
    expect(r.status).toBe("inconclusive");
    expect(stepStatus(r, "pin")).toBe("error");
  });
});

describe("verifySignIn, nonce consumption", () => {
  afterEach(() => vi.restoreAllMocks());

  // A distinct verifier for each test, so the pin cache does not carry over.
  const authorized = (verifierId: string) => {
    const proto = rpc.Server.prototype;
    vi.spyOn(proto, "getNetwork").mockResolvedValue({ passphrase: networkPassphrase, protocolVersion: "25" } as never);
    vi.spyOn(proto, "getLatestLedger").mockResolvedValue({ id: "", sequence: 900, protocolVersion: "25", closeTime: String(now) } as never);
    const data = instanceData(verifierId, REFERENCE_WASM_HASH);
    vi.spyOn(proto, "getLedgerEntries").mockResolvedValue({ latestLedger: 900, entries: [{ key: {}, val: data, lastModifiedLedgerSeq: 1, liveUntilLedgerSeq: 100_000 }] } as never);
    const event = contractErrorEvent(verifierId, 1);
    vi.spyOn(proto, "simulateTransaction").mockResolvedValue({ id: "1", latestLedger: 900, events: [event], _parsed: true, error: "HostError: Error(Contract, #1)" } as never);
  };
  const run = (verifierId: string, nonces: NonceStore) =>
    verifySignIn({
      signature: encodeEntry(buildMessageEntry({ verifierId, account, message, expirationLedger: 1000 })),
      rpcUrl,
      allowHttp: true,
      networkPassphrase,
      domain: message.domain,
      now,
      nonces,
    });

  it("is invalid when another request consumed the nonce first", async () => {
    const verifierId = StrKey.encodeContract(Buffer.alloc(32, 21));
    authorized(verifierId);
    const r = await run(verifierId, { issuedAt: () => now, consume: () => false });
    expect(r.status).toBe("invalid");
    expect(stepStatus(r, "consume")).toBe("fail");
  });

  it("is inconclusive when consuming the nonce fails", async () => {
    const verifierId = StrKey.encodeContract(Buffer.alloc(32, 22));
    authorized(verifierId);
    const r = await run(verifierId, { issuedAt: () => now, consume: () => Promise.reject(new Error("store down")) });
    expect(r.status).toBe("inconclusive");
    expect(stepStatus(r, "consume")).toBe("error");
  });

  it("consumes the nonce once on valid", async () => {
    const verifierId = StrKey.encodeContract(Buffer.alloc(32, 23));
    authorized(verifierId);
    const consume = vi.fn(() => true);
    const r = await run(verifierId, { issuedAt: () => now, consume });
    expect(r.status).toBe("valid");
    expect(consume).toHaveBeenCalledExactlyOnceWith(message.nonce);
    expect(stepStatus(r, "consume")).toBe("pass");
  });

  it("works with MemoryNonceStore and createSignInMessage: valid once, then a replay is invalid", async () => {
    const verifierId = StrKey.encodeContract(Buffer.alloc(32, 24));
    authorized(verifierId);
    const store = new MemoryNonceStore({ now: () => now });
    const signed = createSignInMessage({ domain: message.domain, statement: "Sign in", ...store.issue() });
    const signature = encodeEntry(buildMessageEntry({ verifierId, account, message: signed, expirationLedger: 1000 }));
    const once = () => verifySignIn({ signature, rpcUrl, allowHttp: true, networkPassphrase, domain: message.domain, now, nonces: store });
    expect((await once()).status).toBe("valid");
    const replay = await once();
    expect(replay.status).toBe("invalid");
    expect(stepStatus(replay, "freshness")).toBe("fail");
  });
});
