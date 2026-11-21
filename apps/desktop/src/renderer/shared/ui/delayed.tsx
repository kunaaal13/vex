import { type ReactNode, useState } from "react"

import { useTimeout } from "@/shared/hooks/use-timeout"

/** Shows `children` only after `ms`, so a fast load never flashes its loading text. */
export function Delayed({ children, ms = 150 }: { children: ReactNode; ms?: number | undefined }) {
  const [shown, setShown] = useState(false)

  useTimeout(() => setShown(true), ms)

  return shown ? children : null
}
