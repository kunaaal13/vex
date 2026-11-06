import { isError } from "./guards"

/** What to show for a caught value: its message when it is an `Error`, else `fallback`. */
export function errorMessage(cause: unknown, fallback: string): string {
  return isError(cause) && cause.message ? cause.message : fallback
}
