"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formValues, type FormState } from "@/lib/validation/form-state";
import { onboardingFields, onboardingSchema } from "@/lib/validation/profile";

export async function completeOnboarding(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  // Server Actions are public endpoints: always re-check the session here.
  const user = await getCurrentUser();
  const values = formValues(formData, onboardingFields);

  const parsed = onboardingSchema.safeParse(values);
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors, values };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      business_name: parsed.data.business_name || null,
      full_name: parsed.data.full_name || null,
      email: parsed.data.email,
      onboarded_at: new Date().toISOString(),
    })
    .eq("id", user.id);

  if (error) {
    console.error("completeOnboarding failed", error.message);
    return {
      error: "We couldn't save your details. Please try again.",
      values,
    };
  }

  redirect("/dashboard");
}
