import { describe, expect, it } from "vitest";
import { checkDescription, checkEmail, checkName, checkPhone, countryFromNumber, countryOptions, DEFAULT_LIMITS, e164Of, emailSuggestion, expectedDigits, formatPhone, internationalPhone, nationalDigits, phoneComplete, phoneExample } from "../rules";
import { TEXT } from "../i18n";

/** The same rules as backend/src/services/parentDesk/validate.ts. */
describe("parent form rules", () => {
  it("validates mobile numbers for the chosen country, international included", () => {
    expect(checkPhone("0788 123 456", "RW")).toEqual({ error: null, e164: "+250788123456" });
    expect(checkPhone("0712 345 678", "KE").e164).toBe("+254712345678");
    expect(checkPhone("07400 123456", "GB").e164).toBe("+447400123456");
    expect(checkPhone("06 12 34 56 78", "FR").e164).toBe("+33612345678");
    expect(checkPhone("788 123 456", "RW")).toEqual({ error: null, e164: "+250788123456" });
    expect(checkPhone("0788 12", "RW", undefined, "Rwanda").error).toBe("Too short: Rwanda mobile numbers have 9 digits after the code.");
    expect(checkPhone("252 123 456", "RW", undefined, "Rwanda").error).toBe("Rwanda mobile numbers start with 7."); // landline
    expect(checkPhone("+254712345678", "RW").error).toMatch(/another country/);
    expect(checkPhone("", "RW").error).toMatch(/needed/);
  });

  it("formats as typed and spots a number's own country", () => {
    expect(formatPhone("0788123456", "RW")).toBe("788 123 456");
    expect(countryFromNumber("+254 712 345 678", "RW")).toBe("KE");
    expect(countryFromNumber("+250 788", "RW")).toBeNull();
    expect(countryFromNumber("0788", "RW")).toBeNull();
  });

  it("keeps only the digits after the country code, whatever is typed or pasted", () => {
    expect(expectedDigits("RW")).toBe(9);
    expect(phoneExample("RW")).toBe("788 123 456");
    for (const typed of ["0788123456", "788123456", "+250 788 123 456", "250788123456", "00250788123456", "0788 123 456"]) {
      expect(nationalDigits(typed, "RW")).toBe("788123456");
    }
    expect(formatPhone("7881234567777", "RW")).toBe("788 123 456"); // never longer than the country allows
    expect(formatPhone("78812", "RW")).toBe("788 12");
    expect(phoneComplete("788 12", "RW")).toBe(false);
    expect(phoneComplete("788 123 456", "RW")).toBe(true);
    expect(e164Of("788 123 456", "RW")).toBe("+250788123456");
    expect(internationalPhone("788 123 456", "RW")).toBe("+250 788 123 456");
    expect(formatPhone("0712345678", "KE")).toBe("712 345678");
    expect(checkPhone("712 345678", "KE").e164).toBe("+254712345678");
  });

  it("speaks Kinyarwanda", () => {
    const rw = TEXT.rw.rules;
    expect(checkPhone("", "RW", rw).error).toBe(rw.phoneNeeded);
    expect(checkPhone("788 12", "RW", rw, "Rwanda").error).toBe("Ni ngufi: nimero zo muri Rwanda zigira imibare 9 nyuma ya kode.");
    expect(checkName("", 3, 120, true, rw)).toBe("Andika amazina yawe.");
    expect(checkEmail("x@", rw)).toBe(rw.emailWrong);
    expect(checkDescription("too short", DEFAULT_LIMITS, rw)).toBe(rw.tellMore(20));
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
