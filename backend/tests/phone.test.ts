import { describe, expect, test } from "bun:test";
import { normalisePhone } from "@click72/shared";
import { maskPhone } from "../src/lib/phone";

describe("normalisePhone (@click72/shared)", () => {
  test("normalises Indian mobiles in 6+ formats to the same E.164", () => {
    const formats = [
      "9876543210",
      "98765 43210",
      "+91 98765 43210",
      "+91-98765-43210",
      "(+91) 98765 43210",
      "09876543210",
      "0091 98765 43210",
      "0091-98765-43210",
    ];
    for (const raw of formats) {
      expect(normalisePhone(raw, "IN")).toEqual({ e164: "+919876543210", valid: true });
    }
  });

  test("normalises an Indian landline number", () => {
    expect(normalisePhone("022-2234-5678", "IN")).toEqual({ e164: "+912222345678", valid: true });
  });

  test("normalises foreign numbers with + or 00 prefix regardless of defaultCountry", () => {
    expect(normalisePhone("+1 (415) 555-2671", "IN")).toEqual({ e164: "+14155552671", valid: true });
    expect(normalisePhone("0044 20 7946 0958", "IN")).toEqual({ e164: "+442079460958", valid: true });
    expect(normalisePhone("0091 98765 43210", "US")).toEqual({ e164: "+919876543210", valid: true });
  });

  test("parses national numbers using a non-IN defaultCountry", () => {
    expect(normalisePhone("(415) 555-2671", "US")).toEqual({ e164: "+14155552671", valid: true });
    expect(normalisePhone("07911 123456", "GB")).toEqual({ e164: "+447911123456", valid: true });
  });

  test("returns invalid and null E.164 for garbage inputs", () => {
    for (const bad of ["", "   ", "abc", "123", "not-a-phone-123", "98765"]) {
      expect(normalisePhone(bad, "IN")).toEqual({ e164: null, valid: false });
    }
  });
});

describe("maskPhone (backend/src/lib/phone.ts)", () => {
  test("masks all digits except the last 4", () => {
    expect(maskPhone("+919876543210")).toBe("*********3210");
    expect(maskPhone("1234")).toBe("****");
    expect(maskPhone(null)).toBeNull();
  });
});
