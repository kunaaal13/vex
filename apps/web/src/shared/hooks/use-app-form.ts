import { createFormHook } from "@tanstack/react-form"

import { FormTextField, FormTextarea } from "@/shared/ui/form-field"

import { fieldContext, formContext } from "./form-context"

/** Typed form hook with shared Base UI controls; schemas and submission stay in each page. */
export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField: FormTextField, Textarea: FormTextarea },
  formComponents: {},
})
