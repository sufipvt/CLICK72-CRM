import { describe, expect, test } from "bun:test";
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  normaliseRecoveryCode,
  timeStep,
  totpAt,
  verifyTotp,
} from "../src/lib/totp";

// RFC 6238 appendix B, SHA-1 rows. The seed is the ASCII "12345678901234567890"; the RFC prints 8 digits,
// authenticator apps show the last 6.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));
const RFC_VECTORS: [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

describe("TOTP (RFC 6238, D-029)", () => {
  test("matches every RFC 6238 SHA-1 test vector", () => {
    for (const [seconds, code] of RFC_VECTORS) {
      expect(totpAt(RFC_SECRET, timeStep(new Date(seconds * 1000)))).toBe(code.slice(-6));
    }
  });

  test("base32 round trip, and the decoder ignores case, spaces and padding", () => {
    const bytes = Buffer.from("12345678901234567890");
    expect(base32Encode(bytes)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq==")).toEqual(bytes);
    expect(() => base32Decode("GEZD1")).toThrow();
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
  });

  test("accepts now and ±1 step, refuses ±2; returns the step that matched", () => {
    const now = new Date(1_234_567_890_000);
    const step = timeStep(now);
    for (const offset of [-1, 0, 1]) {
      expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + offset), now)).toBe(step + offset);
    }
    for (const offset of [-2, 2]) expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + offset), now)).toBeNull();
  });

  test("refuses anything that is not 6 digits", () => {
    const now = new Date(1_234_567_890_000);
    const code = totpAt(RFC_SECRET, timeStep(now));
    for (const bad of ["", "12345", "1234567", `${code} `, "abcdef", `0${code}`]) {
      expect(verifyTotp(RFC_SECRET, bad, now)).toBeNull();
    }
  });

  test("recovery codes: 10, unique, xxxxx-xxxxx; input normalised", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    expect(normaliseRecoveryCode(" K7M2P X9Q4A ")).toBe("k7m2p-x9q4a");
    expect(normaliseRecoveryCode("k7m2px9q4a")).toBe("k7m2p-x9q4a");
  });
});
