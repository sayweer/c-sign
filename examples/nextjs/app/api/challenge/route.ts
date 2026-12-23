import { createSignInMessage } from "stellar-c-sign";
import { DOMAIN, STATEMENT, nonces } from "@/lib/c-sign";

/** GET /api/challenge -> the message the wallet signs. A new nonce on every request. */
export function GET(): Response {
  return Response.json(createSignInMessage({ domain: DOMAIN, statement: STATEMENT, ...nonces.issue() }), {
    headers: { "cache-control": "no-store" },
  });
}
