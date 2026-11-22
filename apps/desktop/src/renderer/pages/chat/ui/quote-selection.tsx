import { type RefObject, useState } from "react"

import { useEventListener } from "@/shared/hooks/use-event-listener"
import { Button } from "@/shared/ui/button"
import { Quote } from "@/shared/ui/icons"

interface Spot {
  text: string
  top: number
  left: number
}

/**
 * Selecting text in the conversation offers "Add to chat", which quotes it into the composer.
 * Hidden when the selection clears or the conversation scrolls.
 */
export function QuoteSelection({
  container,
  onQuote,
}: {
  container: RefObject<HTMLElement | null>
  onQuote: (text: string) => void
}) {
  const [spot, setSpot] = useState<Spot | null>(null)

  useEventListener("selectionchange", () => {
    const selection = document.getSelection()
    const text = selection?.toString().trim() ?? ""
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null
    const inside = range ? container.current?.contains(range.commonAncestorContainer) : false

    if (!text || !range || !inside) {
      setSpot(null)

      return
    }

    const box = range.getBoundingClientRect()

    setSpot({ text, top: box.top - 40, left: box.left + box.width / 2 })
  })

  // Scroll does not bubble, but it passes the document on the way down: catching it there means
  // the conversation's scroller never has to be read from its ref during render.
  useEventListener(
    "scroll",
    (event) => {
      if (event.target === container.current) setSpot(null)
    },
    { capture: true },
  )

  if (!spot) return null

  return (
    <Button
      size="sm"
      variant="outline"
      className="fixed z-50 -translate-x-1/2 bg-popover shadow-xs"
      style={{ top: Math.max(8, spot.top), left: spot.left }}
      // Keep the selection while clicking.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        onQuote(spot.text)
        document.getSelection()?.removeAllRanges()
        setSpot(null)
      }}
    >
      <Quote aria-hidden="true" />
      Add to chat
    </Button>
  )
}
