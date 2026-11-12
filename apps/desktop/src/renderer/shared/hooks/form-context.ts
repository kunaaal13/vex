import { createFormHookContexts } from "@tanstack/react-form"

/** Shared contexts for typed form controls; no page-specific values live here. */
export const { fieldContext, formContext, useFieldContext } = createFormHookContexts()
