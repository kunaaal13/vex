import { hasKey, isString } from "@kriyabot/shared/guards"
import { useSelector } from "@tanstack/react-form"
import { useId, type ComponentProps } from "react"

import { useFieldContext } from "@/shared/hooks/form-context"

import { Input } from "./input"
import { Label } from "./label"
import { Textarea } from "./textarea"

/** Field-local validation messages from string validators or Standard Schema issues. */
export function FieldErrors({ errors, id }: { errors: readonly unknown[]; id?: string }) {
  const messages = errors.flatMap((error) => {
    if (isString(error)) return [error]

    if (hasKey(error, "message") && isString(error.message)) return [error.message]

    return []
  })

  if (!messages.length) return null

  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {[...new Set(messages)].join(". ")}
    </p>
  )
}

/** Textarea bound to its AppField, with field-local subscriptions and accessible errors. */
export function FormTextarea({
  label,
  ...props
}: Omit<
  ComponentProps<typeof Textarea>,
  "value" | "defaultValue" | "onChange" | "onBlur" | "name" | "id"
> & { label: string }) {
  const field = useFieldContext<string>()

  const id = useId()

  const value = useSelector(field.store, (state) => state.value)

  const meta = useSelector(field.store, (state) => state.meta)

  const invalid = meta.isTouched && !meta.isValid

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        {...props}
        id={id}
        name={field.name}
        value={value}
        onBlur={field.handleBlur}
        onChange={(event) => field.handleChange(event.target.value)}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : props["aria-describedby"]}
      />
      {invalid ? <FieldErrors id={`${id}-error`} errors={meta.errors} /> : null}
    </div>
  )
}

/** Base UI input bound to its AppField, including blur, accessible errors and field value. */
export function FormTextField({
  label,
  ...props
}: Omit<
  ComponentProps<typeof Input>,
  "value" | "defaultValue" | "onChange" | "onBlur" | "name" | "id"
> & { label: string }) {
  const field = useFieldContext<string>()

  const id = useId()

  const value = useSelector(field.store, (state) => state.value)

  const meta = useSelector(field.store, (state) => state.meta)

  const invalid = meta.isTouched && !meta.isValid

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        {...props}
        id={id}
        name={field.name}
        value={value}
        onBlur={field.handleBlur}
        onChange={(event) => field.handleChange(event.target.value)}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : props["aria-describedby"]}
      />
      {invalid ? <FieldErrors id={`${id}-error`} errors={meta.errors} /> : null}
    </div>
  )
}
