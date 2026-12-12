import { describe, expect, it } from "vitest";
import { checkDescription, checkEmail, checkName, checkPhone, countryFromNumber, countryOptions, DEFAULT_LIMITS, emailSuggestion, formatPhone } from "../rules";

/** The same rules as backend/src/services/parentDesk/validate.ts. */
describe("parent form rules", () => {
  it("validates mobile numbers for the chosen country, international included", () => {
    expect(checkPhone("0788 123 456", "RW")).toEqual({ error: null, e164: "+250788123456" });
    expect(checkPhone("0712 345 678", "KE").e164).toBe("+254712345678");
    expect(checkPhone("07400 123456", "GB").e164).toBe("+447400123456");
    expect(checkPhone("06 12 34 56 78", "FR").e164).toBe("+33612345678");
    expect(checkPhone("0788 12", "RW").error).toMatch(/valid mobile/);
    expect(checkPhone("0252 123 456", "RW").error).toMatch(/valid mobile/); // landline
    expect(checkPhone("+254712345678", "RW").error).toMatch(/another country/);
    expect(checkPhone("", "RW").error).toMatch(/needed/);
  });

  it("formats as typed and spots a number's own country", () => {
    expect(formatPhone("0788123456", "RW")).toBe("0788 123 456");
    expect(countryFromNumber("+254 712 345 678", "RW")).toBe("KE");
    expect(countryFromNumber("+250 788", "RW")).toBeNull();
    expect(countryFromNumber("0788", "RW")).toBeNull();
  });

  it("lists the region's countries first", () => {
    expect(countryOptions().slice(0, 4).map((c) => c.code)).toEqual(["RW", "UG", "KE", "TZ"]);
    expect(countryOptions().find((c) => c.code === "RW")?.dial).toBe("+250");
  });

  it("needs a real e-mail and offers a fix for slips", () => {
    expect(checkEmail("")).toMatch(/needed/);
    expect(checkEmail("marie@")).toMatch(/doesn't look right/);
    expect(checkEmail("x@mailinator.com")).toMatch(/keep/);
    expect(checkEmail("marie.uwase@gmail.com")).toBeNull();
    expect(emailSuggestion("marie@gmial.com")).toBe("marie@gmail.com");
    expect(emailSuggestion("marie@yahoo.con")).toBe("marie@yahoo.com");
    expect(emailSuggestion("marie@gmail.com")).toBeNull();
    expect(emailSuggestion("head@school.rw")).toBeNull();
  });

  it("checks names and long text", () => {
    expect(checkName("Marie", 3, 120, true)).toMatch(/first and last/);
    expect(checkName("Marie Uwase", 3, 120, true)).toBeNull();
    expect(checkName("Ngabo-Mugisha O'Neil", 3, 120, true)).toBeNull();
    expect(checkName("K3za", 3, 80, false)).toMatch(/Letters only/);
    expect(checkDescription("too short", DEFAULT_LIMITS)).toMatch(/at least 20/);
    expect(checkDescription("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", DEFAULT_LIMITS)).toMatch(/own words/);
    expect(checkDescription("The report card shows no maths mark for term one.", DEFAULT_LIMITS)).toBeNull();
  });
});

describe("default phone country", () => {
  it("is Rwanda for an en-US browser, a neighbour when the browser says so", async () => {
    const { guessCountry } = await import("../rules");
    const langs = Object.getOwnPropertyDescriptor(Navigator.prototype, "languages")!;
    Object.defineProperty(navigator, "languages", { configurable: true, get: () => ["en-US", "en"] });
    expect(guessCountry()).toBe("RW");
    Object.defineProperty(navigator, "languages", { configurable: true, get: () => ["sw-KE", "en"] });
    expect(guessCountry()).toBe("KE");
    Object.defineProperty(Navigator.prototype, "languages", langs);
    delete (navigator as any).languages;
  });
});
