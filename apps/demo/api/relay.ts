import { Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { NETWORK_PASSPHRASE, RPC_URL, sponsor } from "./_lib/config.js";
import { admits, authAdmissible } from "./_lib/guard.js";
import { json, rateLimited } from "./_lib/http.js";

/**
 * One sponsor pays for every request, and serverless instances share no memory,
 * so two requests can build transactions with the same sequence number. Only one
 * of them can apply. The other is rejected (txBAD_SEQ, or TRY_AGAIN_LATER while
 * the first is pending), or it is accepted by another RPC node and then dropped
 * from the ledger. In those cases the relay builds the transaction again on the
 * new sequence number, up to this many times. Every other failure is returned
 * at once. Resubmitting cannot apply a call twice: the account's authorization
 * entries carry nonces, and a deployment's address is fixed by its salt.
 */
const SUBMIT_ATTEMPTS = 5;

/**
 * Fee sponsor for the demo wallet, speaking the smart-account-kit relayer
 * protocol: POST { func, auth } -> { success, data: { hash, status } }.
 * The account's own signatures are in `auth`; the sponsor only pays.
 */
export async function POST(request: Request): Promise<Response> {
  const fail = (error: string, status: number) => json({ success: false, error }, status);
  if (rateLimited(request, 20)) return fail("Too many requests", 429);
  const keypair = sponsor();
  if (!keypair) return fail("Relay is not configured", 503);

  const body = (await request.json().catch(() => null)) as { func?: unknown; auth?: unknown } | null;
  if (!body || typeof body.func !== "string" || !Array.isArray(body.auth) || body.auth.length > 4) {
    return fail("Expected { func, auth }", 400);
  }
  let func: xdr.HostFunction;
  let auth: xdr.SorobanAuthorizationEntry[];
  try {
    func = xdr.HostFunction.fromXDR(body.func, "base64");
    auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(String(a), "base64"));
  } catch {
    return fail("Malformed XDR", 400);
  }

  const server = new rpc.Server(RPC_URL);
  const refusal = await admits(func, server);
  if (refusal) return fail(refusal, 403);
  if (!authAdmissible(auth, keypair.publicKey())) return fail("Authorization entries must be the account's own", 403);

  try {
    // Footprint and fees do not depend on the sequence number, so one simulation serves every attempt.
    const probe = await build(server, keypair.publicKey(), func, auth);
    // Entries are present, so the RPC simulates in enforcing mode and checks the signatures.
    const sim = await server.simulateTransaction(probe);
    if (rpc.Api.isSimulationError(sim)) return fail(`Simulation failed: ${sim.error.split("\n")[0]}`, 400);

    for (let attempt = 1; ; attempt++) {
      // A retry reloads the sponsor: its sequence number has moved on since the last attempt.
      const tx = attempt === 1 ? probe : await build(server, keypair.publicKey(), func, auth);
      const prepared = rpc.assembleTransaction(tx, sim).build();
      prepared.sign(keypair);
      const sent = await server.sendTransaction(prepared);
      let lost: string;
      if (sent.status === "TRY_AGAIN_LATER" || (sent.status === "ERROR" && resultCode(sent) === "txBadSeq")) {
        lost = `Submission rejected (${sent.status})`;
      } else if (sent.status === "ERROR") {
        return fail(`Submission rejected (${sent.status})`, 502);
      } else {
        const done = await settle(server, sent.hash, keypair.publicKey(), BigInt(prepared.sequence));
        if (done === "lost") {
          lost = `Transaction NOT_FOUND (${sent.hash})`;
        } else if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
          return fail(`Transaction ${done.status} (${sent.hash})`, 502);
        } else {
          return json({ success: true, data: { hash: sent.hash, status: done.status } });
        }
      }
      if (attempt === SUBMIT_ATTEMPTS) return fail(lost, 502);
      await sleep(attempt * 1000 + Math.random() * 1000);
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e), 502);
  }
}

async function build(server: rpc.Server, sponsorId: string, func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]) {
  const source = await server.getAccount(sponsorId);
  return new TransactionBuilder(source, { fee: "100000", networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setTimeout(60)
    .build();
}

const resultCode = (sent: rpc.Api.SendTransactionResponse) => sent.errorResult?.result().switch().name;

/**
 * Waits for a submitted transaction. Returns "lost" when another transaction
 * used its sequence number, so it will never apply. The sponsor entry and the
 * transaction can come from RPC views at different ledgers, so a missing
 * transaction counts as lost only once getTransaction has reached the ledger in
 * which the sponsor was seen with the number used: had this transaction applied,
 * it would be in that ledger or an earlier one.
 */
async function settle(server: rpc.Server, hash: string, sponsorId: string, sequence: bigint) {
  const sponsorKey = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(sponsorId).xdrPublicKey() }));
  // Kept from the first sighting: later sponsor transactions keep moving the entry's own ledger.
  let usedBy: number | undefined;
  let tx = await server.getTransaction(hash);
  for (let i = 0; i < 30 && tx.status === rpc.Api.GetTransactionStatus.NOT_FOUND; i++) {
    if (usedBy === undefined) {
      const { entries, latestLedger } = await server.getLedgerEntries(sponsorKey);
      const entry = entries[0];
      if (entry && BigInt(entry.val.account().seqNum().toString()) >= sequence) usedBy = entry.lastModifiedLedgerSeq ?? latestLedger;
    }
    if (usedBy !== undefined && tx.latestLedger >= usedBy) return "lost" as const;
    await sleep(1000);
    tx = await server.getTransaction(hash);
  }
  return tx;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
