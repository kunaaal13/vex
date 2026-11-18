import { type ReactNode, useState } from "react"

import { useTimeout } from "@/shared/hooks/use-timeout"

/** Whether `ms` has passed since mount; for text a caller places itself rather than wraps. */
export function useDelayed(ms = 150): boolean {
  const [shown, setShown] = useState(false)

  useTimeout(() => setShown(true), ms)

  return shown
}

/** Shows `children` only after `ms`, so a fast load never flashes its loading text. */
export function Delayed({ children, ms = 150 }: { children: ReactNode; ms?: number }) {
  return useDelayed(ms) ? children : null
}
