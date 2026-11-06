import { isString } from "@kriyabot/shared/guards"

/** A text field from a submitted form, trimmed; files and missing fields read as "". */
export function formText(form: FormData, name: string): string {
  const value = form.get(name)

  return isString(value) ? value.trim() : ""
}
