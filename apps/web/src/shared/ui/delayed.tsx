import { type ReactNode, useEffect, useState } from "react"

/** Shows `children` only after `ms`, so a fast load never flashes its loading text. */
export function Delayed({ children, ms = 150 }: { children: ReactNode; ms?: number }) {
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setShown(true), ms)

    return () => clearTimeout(timer)
  }, [ms])

  return shown ? children : null
}
