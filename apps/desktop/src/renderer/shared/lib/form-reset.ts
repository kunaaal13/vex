import { hasKey, isArray, isObject } from "@vex/core/shared/guards"

/** The part of a TanStack `FormApi` a post-save reset needs. */
export interface ResettableForm<TValues> {
  state: { values: TValues }
  reset: (values: TValues) => void
}

/** Structural equality for form values: primitives, arrays and plain objects. */
export function sameValues<TValue>(a: TValue, b: TValue): boolean {
  if (Object.is(a, b)) return true

  if (isArray(a) || isArray(b)) {
    if (!isArray(a) || !isArray(b) || a.length !== b.length) return false

    return a.every((item, index) => sameValues(item, b[index]))
  }

  if (!isObject(a) || !isObject(b)) return false

  const keys = Object.keys(a)

  if (keys.length !== Object.keys(b).length) return false

  return keys.every((key) => hasKey(b, key) && sameValues(a[key], b[key]))
}

/**
 * After a save lands, makes the saved values (by default, the submitted ones) the new baseline,
 * unless the user typed while the request ran: then their newer draft stays and remains unsaved.
 * Returns whether it reset.
 */
export function resetIfUnchanged<TValues>(
  form: ResettableForm<TValues>,
  submitted: TValues,
  saved: TValues = submitted,
): boolean {
  const unchanged = sameValues(form.state.values, submitted)

  if (unchanged) form.reset(saved)

  return unchanged
}
