import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../config/env";

export function randomTokenBase64Url(byteLength = 32): string {
  return randomBytes(byteLength).toString("base64url");
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function hmacSha256Bytes(secret: string, value: string): Buffer {
  return createHmac("sha256", secret).update(value).digest();
}

export function hmacSha256Hex(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value).digest("hex");
}

export function hashSessionToken(rawToken: string): Uint8Array<ArrayBuffer> {
  const digest = hmacSha256Bytes(env.SESSION_PEPPER, rawToken);
  return Uint8Array.from(digest);
}

export function hashIp(ip: string): string {
  return hmacSha256Hex(env.IP_HASH_SALT, ip);
}

/**
 * Keyed hash of an email for audit rows and Redis keys, so neither holds the address (docs/04 §8).
 * Reuses IP_HASH_SALT with an "email:" prefix so the same string can never collide with an IP hash.
 */
export function hashEmail(email: string): string {
  return hmacSha256Hex(env.IP_HASH_SALT, `email:${email.trim().toLowerCase()}`);
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
