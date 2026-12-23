import { MemoryNonceStore } from "stellar-c-sign";

/** Your own host, from configuration and never from the request: lower-case, with the port unless it is 443. */
export const DOMAIN = process.env.DOMAIN ?? "localhost:3000";
export const STATEMENT = "Sign in to the C-Sign Next.js example.";

// One server process. Next.js may bundle each route on its own, so the store is kept on
// globalThis to stay a single instance across routes and hot reloads. With several
// instances or serverless functions, implement NonceStore on Redis or your database
// (see the stellar-c-sign README).
const shared = globalThis as typeof globalThis & { csignNonces?: MemoryNonceStore };
export const nonces = (shared.csignNonces ??= new MemoryNonceStore());
