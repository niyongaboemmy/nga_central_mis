import { describe, expect, it } from "vitest";
import { fromPasted } from "../TrackPage";
import { webMailOf } from "../DoneView";

describe("pasting into the tracking form", () => {
  it("finds the reference and the code in whatever the parent copied", () => {
    expect(fromPasted("PHD-2026-00042")).toEqual({ reference: "PHD-2026-00042", code: undefined });
    expect(fromPasted("123456")).toEqual({ reference: undefined, code: "123456" });
    expect(fromPasted(" Your access code: 123 456 ")).toEqual({ reference: undefined, code: "123456" });
    expect(fromPasted("Your case:\n• NGA Cambridge Program — PHD-2026-00042\n\nYour access code: 908172\nKeep it private.")).toEqual({ reference: "PHD-2026-00042", code: "908172" });
    expect(fromPasted("Kode yawe y'ibanga: 445566 · phd 2026 00107")).toEqual({ reference: "PHD-2026-00107", code: "445566" });
    expect(fromPasted("hello")).toEqual({ reference: undefined, code: undefined });
  });

  it("offers the right web mail for common addresses", () => {
    expect(webMailOf("marie@gmail.com")?.app).toBe("Gmail");
    expect(webMailOf("marie@outlook.com")?.app).toBe("Outlook");
    expect(webMailOf("marie@school.rw")).toBeNull();
  });
});
