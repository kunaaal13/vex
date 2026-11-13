import { useEffect, useRef, useState } from "react"

/** Within this many pixels of the end counts as reading the newest content. */
const NEAR_END_PX = 80

/**
 * Keeps a scrolling list at its end while the reader is there, and leaves it alone once they scroll
 * up to read: growth (new items or streaming text) follows only when pinned. `enabled` re-binds when
 * the list mounts. `atEnd` drives a jump-to-latest button.
 */
export function useStickToBottom(enabled: boolean) {
  const scroller = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const [atEnd, setAtEnd] = useState(true)

  useEffect(() => {
    const element = scroller.current
    const inner = content.current

    if (!enabled || !element || !inner) return undefined

    const onScroll = () => {
      const near = element.scrollHeight - element.scrollTop - element.clientHeight < NEAR_END_PX

      pinned.current = near
      setAtEnd(near)
    }

    const observer = new ResizeObserver(() => {
      if (pinned.current) element.scrollTop = element.scrollHeight
    })

    element.addEventListener("scroll", onScroll, { passive: true })
    observer.observe(inner)
    element.scrollTop = element.scrollHeight

    return () => {
      element.removeEventListener("scroll", onScroll)
      observer.disconnect()
    }
  }, [enabled])

  function jump() {
    pinned.current = true
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" })
  }

  /** Stops following the end, so a jump further up is not pulled back down as content grows. */
  function release() {
    pinned.current = false
  }

  return { scroller, content, atEnd, jump, release }
}
