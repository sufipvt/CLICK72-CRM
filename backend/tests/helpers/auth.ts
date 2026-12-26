import type { Client } from "pg";
import { runSeed } from "../../scripts/seed";
import { app } from "../../src/app";
import { getSessionCookieName } from "../../src/lib/cookies";
import { hashSessionToken } from "../../src/lib/hash";
import { redis } from "../../src/lib/redis";
import { timeStep, totpAt } from "../../src/lib/totp";
import { ACCOUNT_KEY_PREFIX } from "../../src/modules/auth/account-limits";
import { LOGIN_KEY_PREFIX } from "../../src/modules/auth/login-limits";
import { INVITE_LIMIT_KEY_PREFIX } from "../../src/modules/invitations/invitations.service";
import { PLATFORM_LOGIN_KEY_PREFIX } from "../../src/modules/platform-auth/platform-auth.service";
import { resetTestTables } from "./test-db";

export const SEED_PASSWORD = "seed-test-password";
export const DEMO_OWNER = "owner@demo.click72.test";
export const DEMO_MANAGER = "manager@demo.click72.test";
export const DEMO_SALES = "sales1@demo.click72.test";
export const SECOND_OWNER = "owner@second.click72.test";
export const SECOND_SALES = "sales1@second.click72.test";
export const DEFAULT_IP = "203.0.113.10";

/** Empty tables, seeded businesses, no login or account-limit counters left from another test. */
export async function freshSeed(admin: Client): Promise<void> {
  await resetTestTables(admin);
  await clearLoginCounters();
  await runSeed({ password: SEED_PASSWORD });
}

export async function clearLoginCounters(): Promise<void> {
  if (redis.status === "wait") await redis.connect();
  for (const prefix of [LOGIN_KEY_PREFIX, PLATFORM_LOGIN_KEY_PREFIX, ACCOUNT_KEY_PREFIX, INVITE_LIMIT_KEY_PREFIX]) {
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 500);
      if (keys.length > 0) await redis.del(...keys);
      cursor = next;
    } while (cursor !== "0");
  }
}

export interface CallOptions {
  cookie?: string;
  ip?: string;
  body?: unknown;
  /** Send X-C72-Client: 1 (default true). */
  client?: boolean;
  headers?: Record<string, string>;
}

/**
 * Calls the real app. The third argument plays Bun's server, so `clientIp(c)` sees `ip` as the socket address.
 */
export async function call(method: string, path: string, opts: CallOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.client !== false) headers["X-C72-Client"] = "1";
  if (opts.cookie) headers.Cookie = `${getSessionCookieName()}=${opts.cookie}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const ip = opts.ip ?? DEFAULT_IP;
  return app.request(
    path,
    { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
    { requestIP: () => ({ address: ip }) },
  );
}

/** The session token from a Set-Cookie header, or null when there is none (or it clears the cookie). */
export function sessionTokenFrom(res: Response): string | null {
  const name = getSessionCookieName();
  for (const header of res.headers.getSetCookie()) {
    if (!header.startsWith(`${name}=`)) continue;
    const value = header.slice(name.length + 1).split(";")[0] ?? "";
    return value.length > 0 ? value : null;
  }
  return null;
}

export function setCookieHeader(res: Response): string {
  const name = getSessionCookieName();
  return res.headers.getSetCookie().find((h) => h.startsWith(`${name}=`)) ?? "";
}

export async function login(
  email: string,
  password = SEED_PASSWORD,
  opts: Omit<CallOptions, "body"> = {},
): Promise<{ res: Response; token: string | null }> {
  const res = await call("POST", "/api/v1/auth/login", { ...opts, body: { email, password } });
  return { res, token: sessionTokenFrom(res) };
}

export async function signedIn(email: string, opts: Omit<CallOptions, "body"> = {}): Promise<string> {
  const { res, token } = await login(email, SEED_PASSWORD, opts);
  if (res.status !== 200 || !token) throw new Error(`Login for test failed with ${res.status}`);
  return token;
}

/**
 * Marks a session as stepped up just now, straight in the database (D-029). The big suites use this instead of
 * POST /me/step-up, so they never depend on finishing inside the 5-minute window.
 */
export async function markSteppedUp(admin: Client, token: string, at = "now()"): Promise<void> {
  await admin.query(`UPDATE sessions SET step_up_at = ${at} WHERE token_hash = $1`, [
    Buffer.from(hashSessionToken(token)),
  ]);
}

/** The current TOTP code for a secret, `offset` steps away from now. */
export function totpNow(secret: string, offset = 0): string {
  return totpAt(secret, timeStep(new Date()) + offset);
}

export async function userId(admin: Client, email: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
  if (!rows[0]) throw new Error(`No user ${email}`);
  return rows[0].id;
}

export interface ApiError {
  error: { code: string; message: string; fields?: { path: string; message: string }[]; requestId: string };
}

/** Status and parsed JSON body (null for an empty body). */
export async function callJson<T = unknown>(
  method: string,
  path: string,
  opts: CallOptions = {},
): Promise<{ status: number; body: T; text: string }> {
  const res = await call(method, path, opts);
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, text };
}
