import { z } from "zod";

export const onboardingSchema = z
  .object({
    business_name: z.string().trim().max(200, "Keep it under 200 characters"),
    full_name: z.string().trim().max(200, "Keep it under 200 characters"),
    email: z
      .string()
      .trim()
      .max(320)
      .pipe(z.email("Enter a valid email address")),
  })
  .refine((data) => data.business_name || data.full_name, {
    message: "Enter your name or your business name",
    path: ["business_name"],
  });

export const onboardingFields = [
  "business_name",
  "full_name",
  "email",
] as const;
