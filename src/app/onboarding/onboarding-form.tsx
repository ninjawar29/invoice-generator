"use client";

import { useActionState } from "react";
import { Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { completeOnboarding } from "@/lib/actions/profile";
import { initialFormState } from "@/lib/validation/form-state";

type Defaults = { business_name: string; full_name: string; email: string };

export function OnboardingForm({ defaults }: { defaults: Defaults }) {
  const [state, action, pending] = useActionState(
    completeOnboarding,
    initialFormState,
  );
  const values = state.values ?? defaults;
  const errors = state.fieldErrors ?? {};

  return (
    <form action={action} noValidate>
      <FieldGroup>
        <Field data-invalid={!!errors.business_name}>
          <FieldLabel htmlFor="business_name">Business name</FieldLabel>
          <Input
            id="business_name"
            name="business_name"
            defaultValue={values.business_name}
            placeholder="Acme Design Studio"
            aria-invalid={!!errors.business_name}
          />
          <FieldDescription>
            Leave blank if you invoice under your own name.
          </FieldDescription>
          <FieldError>{errors.business_name?.[0]}</FieldError>
        </Field>
        <Field data-invalid={!!errors.full_name}>
          <FieldLabel htmlFor="full_name">Your name</FieldLabel>
          <Input
            id="full_name"
            name="full_name"
            autoComplete="name"
            defaultValue={values.full_name}
            aria-invalid={!!errors.full_name}
          />
          <FieldError>{errors.full_name?.[0]}</FieldError>
        </Field>
        <Field data-invalid={!!errors.email}>
          <FieldLabel htmlFor="email">Email on invoices</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={values.email}
            aria-invalid={!!errors.email}
          />
          <FieldError>{errors.email?.[0]}</FieldError>
        </Field>
        {state.error && <FieldError>{state.error}</FieldError>}
        <Button type="submit" disabled={pending}>
          {pending && <Loader2Icon className="animate-spin" />}
          Continue to dashboard
        </Button>
      </FieldGroup>
    </form>
  );
}
