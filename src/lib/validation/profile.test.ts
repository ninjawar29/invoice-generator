import { describe, expect, it } from "vitest";
import { onboardingSchema } from "./profile";

describe("onboardingSchema", () => {
  it("accepts a business name and email", () => {
    const r = onboardingSchema.safeParse({
      business_name: " Acme ",
      full_name: "",
      email: " a@b.co ",
    });
    expect(r.success && r.data).toEqual({
      business_name: "Acme",
      full_name: "",
      email: "a@b.co",
    });
  });
  it("requires a name or business name", () => {
    const r = onboardingSchema.safeParse({
      business_name: " ",
      full_name: "",
      email: "a@b.co",
    });
    expect(r.success).toBe(false);
  });
  it("rejects an invalid email", () => {
    const r = onboardingSchema.safeParse({
      business_name: "",
      full_name: "Al",
      email: "nope",
    });
    expect(r.success).toBe(false);
  });
});
