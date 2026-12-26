import type { Client } from "pg";
import { SEED_STAFF_EMAIL, SEED_STAFF_MFA_SECRET } from "../../scripts/seed";
import { getSessionCookieName } from "../../src/lib/cookies";
import { hashSessionToken } from "../../src/lib/hash";
import { type CallOptions, call, SEED_PASSWORD, totpNow } from "./auth";

/** Like `call`, with the token in the admin cookie. */
export function staffCall(method: string, path: string, opts: CallOptions = {}): Promise<Response> {
  const { cookie, ...rest } = opts;
  const headers = { ...rest.headers, ...(cookie ? { Cookie: `${getSessionCookieName("admin")}=${cookie}` } : {}) };
  return call(method, `/api/v1/platform${path}`, { ...rest, headers });
}

/** The Set-Cookie line of the admin cookie, or "". */
export function staffCookieHeader(res: Response): string {
  return res.headers.getSetCookie().find((h) => h.startsWith(`${getSessionCookieName("admin")}=`)) ?? "";
}

export function staffTokenFrom(res: Response): string | null {
  return /^[^=]+=([^;]+)/.exec(staffCookieHeader(res))?.[1] ?? null;
}

export async function staffLogin(
  email = SEED_STAFF_EMAIL,
  password = SEED_PASSWORD,
  opts: Omit<CallOptions, "body"> = {},
): Promise<{ res: Response; token: string | null }> {
  const res = await staffCall("POST", "/auth/login", { ...opts, body: { email, password } });
  return { res, token: staffTokenFrom(res) };
}

/** A session waiting for its code. */
export async function staffPending(ip?: string): Promise<string> {
  const { res, token } = await staffLogin(SEED_STAFF_EMAIL, SEED_PASSWORD, { ip });
  if (res.status !== 200 || !token) throw new Error(`Staff login for test failed with ${res.status}`);
  return token;
}

/** Password and code. Forgets the last used code first, so one test can sign in twice within 30 seconds. */
export async function staffSignedIn(admin: Client, ip?: string): Promise<string> {
  const cookie = await staffPending(ip);
  await admin.query("UPDATE platform_admins SET mfa_last_step = NULL");
  const res = await staffCall("POST", "/auth/mfa", { cookie, ip, body: { code: totpNow(SEED_STAFF_MFA_SECRET) } });
  const token = staffTokenFrom(res);
  if (res.status !== 204 || !token) throw new Error(`Staff code for test failed with ${res.status}`);
  return token;
}

export async function staffSessionRow(admin: Client, token: string) {
  const { rows } = await admin.query("SELECT * FROM platform_sessions WHERE token_hash = $1", [
    Buffer.from(hashSessionToken(token)),
  ]);
  return rows[0];
}
