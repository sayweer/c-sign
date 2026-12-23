import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "csign_session";
export const SESSION_TTL_SECONDS = 3600;

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET must be set (32+ characters)");
  return value;
}

const mac = (payload: string) => createHmac("sha256", secret()).update(payload).digest();

/** A signed, expiring session token for `account`: payload.tag, both base64url. */
export function issueSession(account: string): string {
  const payload = `${account}|${Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS}`;
  return `${Buffer.from(payload).toString("base64url")}.${mac(payload).toString("base64url")}`;
}

/** The account a session token belongs to, or null if it is missing, forged or expired. */
export function sessionAccount(token: string | undefined): string | null {
  const [body, tag] = token?.split(".") ?? [];
  if (!body || !tag) return null;
  const payload = Buffer.from(body, "base64url").toString();
  const expected = mac(payload);
  const given = Buffer.from(tag, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const [account, expires] = payload.split("|");
  return account && Number(expires) > Date.now() / 1000 ? account : null;
}
