import { type RefObject, useState } from "react"

import { useEventListener } from "./use-event-listener"

/**
 * Whether focus is inside `ref`'s element, kept from the document's `focusin` / `focusout`, so
 * containers that are not themselves interactive (cards, list rows) need no focus handlers.
 */
export function useFocusWithin(ref: RefObject<HTMLElement | null>): boolean {
  const [inside, setInside] = useState(false)

  const check = (next: EventTarget | null) =>
    setInside(next instanceof Node && Boolean(ref.current?.contains(next)))

  useEventListener("focusin", (event) => check(event.target))
  useEventListener("focusout", (event) => check(event.relatedTarget))

  return inside
}
