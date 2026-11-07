import { useState } from "react"

/**
 * Calls `onChange(next, previous)` during render whenever `value` changes from one render to the
 * next (not on mount): React's "adjust state when a prop changes" pattern, without an effect, so
 * state set in `onChange` shows in the same paint. Keep `onChange` to setState calls.
 */
export function useOnChange<T>(value: T, onChange: (next: T, previous: T) => void): void {
  const [seen, setSeen] = useState(value)

  if (!Object.is(value, seen)) {
    setSeen(value)
    onChange(value, seen)
  }
}
