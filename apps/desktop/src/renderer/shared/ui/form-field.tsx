import { useSelector } from "@tanstack/react-form"
import { hasKey, isString } from "@vex/core/shared/guards"
import { type ComponentProps, type ReactNode, useId } from "react"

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

/** Props a bound control spreads onto its native element. */
interface BoundControl {
  id: string
  name: string
  value: string
  onBlur: () => void
  onValueChange: (value: string) => void
  "aria-invalid": boolean
  "aria-describedby": string | undefined
}

/**
 * The label, field-local subscriptions and accessible errors every bound text control shares;
 * `children` renders the control itself from the bound props.
 */
function FormControl({
  label,
  describedBy,
  children,
}: {
  label: string
  describedBy: string | undefined
  children: (control: BoundControl) => ReactNode
}) {
  const field = useFieldContext<string>()
  const id = useId()
  const value = useSelector(field.store, (state) => state.value)
  const meta = useSelector(field.store, (state) => state.meta)

  const invalid = meta.isTouched && !meta.isValid

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children({
        id,
        name: field.name,
        value,
        onBlur: field.handleBlur,
        onValueChange: field.handleChange,
        "aria-invalid": invalid,
        "aria-describedby": invalid ? `${id}-error` : describedBy,
      })}
      {invalid ? <FieldErrors id={`${id}-error`} errors={meta.errors} /> : null}
    </div>
  )
}

type BoundProps<T extends typeof Input | typeof Textarea> = Omit<
  ComponentProps<T>,
  "value" | "defaultValue" | "onChange" | "onBlur" | "name" | "id"
> & { label: string }

/** Textarea bound to its AppField, with field-local subscriptions and accessible errors. */
export function FormTextarea({ label, ...props }: BoundProps<typeof Textarea>) {
  return (
    <FormControl label={label} describedBy={props["aria-describedby"]}>
      {({ onValueChange, ...control }) => (
        <Textarea {...props} {...control} onChange={(event) => onValueChange(event.target.value)} />
      )}
    </FormControl>
  )
}

/** Base UI input bound to its AppField, including blur, accessible errors and field value. */
export function FormTextField({ label, ...props }: BoundProps<typeof Input>) {
  return (
    <FormControl label={label} describedBy={props["aria-describedby"]}>
      {({ onValueChange, ...control }) => (
        <Input {...props} {...control} onChange={(event) => onValueChange(event.target.value)} />
      )}
    </FormControl>
  )
}
