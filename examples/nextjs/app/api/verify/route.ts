import { cookies } from "next/headers";
import { TESTNET, verifySignIn, type SignedMessage } from "stellar-c-sign";
import { DOMAIN, nonces } from "@/lib/c-sign";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, issueSession } from "@/lib/session";

/**
 * POST /api/verify -> { status, reason, account }. Sets the session cookie only on "valid".
 * C... account: { signature } (the entry carries the message). G... account: { signature, address, message }.
 */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { signature?: unknown; address?: unknown; message?: SignedMessage } | null;
  if (typeof body?.signature !== "string") return Response.json({ error: "signature is required" }, { status: 400 });

  const result = await verifySignIn({
    signature: body.signature,
    address: typeof body.address === "string" ? body.address : undefined,
    message: body.message,
    rpcUrl: TESTNET.rpcUrl,
    networkPassphrase: TESTNET.networkPassphrase,
    domain: DOMAIN,
    nonces,
  });

  if (result.status === "valid" && result.account) {
    (await cookies()).set(SESSION_COOKIE, issueSession(result.account), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
  }
  return Response.json({ status: result.status, reason: result.reason, account: result.account });
}
