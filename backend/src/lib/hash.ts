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

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function hashPassword(plain: string): Promise<string> {
  return Bun.password.hash(plain, {
    algorithm: "argon2id",
    memoryCost: 19456,
    timeCost: 2,
  });
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return Bun.password.verify(plain, hash);
}
