import { describe, expect, test } from "bun:test";
import { passwordProblem } from "../src/lib/password";

describe("passwordProblem (docs/04 §2.1)", () => {
  const email = "priya@shop.test";

  test("a long, uncommon password is fine", () => {
    expect(passwordProblem("a quiet harbour at dawn", email)).toBeNull();
  });

  test("passwords from the bundled common list are refused, whatever their case", () => {
    for (const pw of ["1234567890", "qwertyuiop", "QwErTyUiOp", "iloveyou12"]) {
      expect(passwordProblem(pw, email)).toBe("This password is too common and easy to guess. Choose another one.");
    }
  });

  test("a password containing the email's first part is refused", () => {
    expect(passwordProblem("Priya-loves-long-walks", email)).toBe(
      "The password must not contain the first part of the email address.",
    );
  });

  test("length limits still apply", () => {
    expect(passwordProblem("short", email)).toContain("at least 10");
    expect(passwordProblem("x".repeat(129), email)).toContain("at most 128");
  });
});
