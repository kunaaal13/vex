import { useEffect, useRef, useState } from "react"

import { scrollBehavior } from "@/shared/lib/motion"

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

    let followedTop = element.scrollTop
    const follow = () => {
      element.scrollTop = element.scrollHeight
      followedTop = element.scrollTop
    }
    const onScroll = () => {
      const top = element.scrollTop
      const near = element.scrollHeight - top - element.clientHeight < NEAR_END_PX

      // A scroll event from our last write can arrive after the content grows again.
      if (pinned.current && top === followedTop && !near) return

      pinned.current = near
      setAtEnd(near)
    }

    const observer = new ResizeObserver(() => {
      if (pinned.current) follow()
    })

    element.addEventListener("scroll", onScroll, { passive: true })
    observer.observe(inner)
    follow()

    return () => {
      element.removeEventListener("scroll", onScroll)
      observer.disconnect()
    }
  }, [enabled])

  function jump() {
    pinned.current = true
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: scrollBehavior() })
  }

  /** Stops following the end, so a jump further up is not pulled back down as content grows. */
  function release() {
    pinned.current = false
  }

  return { scroller, content, atEnd, pinned, jump, release }
}
