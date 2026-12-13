import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env } from "../config/env";

const IV_BYTES = 12;
const TAG_BYTES = 16;

function deriveKey(keyVersion: number): Buffer {
  const raw = keyVersion === 1 ? env.C72_DATA_KEY_V1 : process.env[`C72_DATA_KEY_V${keyVersion}`];
  if (!raw) {
    throw new Error(`Missing encryption key for version v${keyVersion}`);
  }
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length === 32) {
    return decoded;
  }
  return createHash("sha256").update(raw).digest();
}

export function encryptSecret(plaintext: string, keyVersion = env.C72_DATA_KEY_CURRENT): string {
  const key = deriveKey(keyVersion);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const payload = Buffer.concat([iv, tag, encrypted]).toString("base64url");
  return `v${keyVersion}:${payload}`;
}

export function decryptSecret(ciphertext: string): string {
  const sep = ciphertext.indexOf(":");
  if (sep <= 1 || !ciphertext.startsWith("v")) {
    throw new Error("Invalid encrypted payload format");
  }
  const version = Number(ciphertext.slice(1, sep));
  if (!Number.isInteger(version) || version < 1) {
    throw new Error("Invalid encryption key version");
  }
  const data = Buffer.from(ciphertext.slice(sep + 1), "base64url");
  if (data.length < IV_BYTES + TAG_BYTES) {
    throw new Error("Truncated encrypted payload");
  }
  const iv = data.subarray(0, IV_BYTES);
  const tag = data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const encrypted = data.subarray(IV_BYTES + TAG_BYTES);

  const key = deriveKey(version);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
