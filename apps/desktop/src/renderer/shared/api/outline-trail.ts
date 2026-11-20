import { TRAIL_PAGE_SIZE } from "@vex/core/chat/messages"
import { isUndefined } from "@vex/core/shared/guards"
import { useState } from "react"

import { type Abortable, useAbortable } from "@/shared/hooks/use-abortable"
import { useLatest } from "@/shared/hooks/use-latest"

/** How one chat's outline reads, orders and shortens its previews. */
export interface TrailSource<M> {
  /** One page of previews after `cursor`, oldest first; a page shorter than the limit is the last. */
  read: (cursor: number) => Promise<readonly M[]>
  /** The cursor a page that ends with `message` continues from. */
  cursorOf: (message: M) => number
  /** Two ordered lists as one; on the same message, `newer`'s copy stays. */
  merge: (older: readonly M[], newer: readonly M[]) => readonly M[]
  /** A message as the outline keeps it once it leaves the chat's projection: its text cut short. */
  preview: (message: M) => M
}

/**
 * A chat's outline previews, read only once something asks for them and kept after that: a later
 * read continues after the last page instead of paging the chat again.
 */
export interface OutlineTrail<M> {
  /** The previews read and folded so far, in order. */
  messages: readonly M[]
  /** Every preview up to the chat's end has been read at least once since the last `stale`. */
  complete: boolean
  /** Whether anything has asked for the outline since the last `reset`. */
  wanted: () => boolean
  /** Marks the outline wanted without reading it yet, for a caller that reads once it can. */
  want: () => void
  /**
   * Marks the outline wanted and reads what it is missing. Resolves false when a read failed, and
   * true when it is complete or the read was retired.
   */
  load: () => Promise<boolean>
  /** Keeps previews of messages that leave the chat's projection, once the outline is wanted. */
  fold: (messages: readonly M[]) => void
  /** The chat may have moved past the last page (its projection was reloaded): read the rest. */
  stale: () => void
  /** Retires a read in flight; the pages it already read stay. */
  abort: () => void
  /** Forgets everything, for another chat. */
  reset: () => void
}

interface Bookkeeping {
  wanted: boolean
  cursor: number
  complete: boolean
  reading: Promise<boolean> | null
}

const FRESH: Bookkeeping = { wanted: false, cursor: 0, complete: false, reading: null }

interface TrailActions<M> {
  source: { readonly current: TrailSource<M> }
  scope: Abortable
  setMessages: (update: (current: readonly M[]) => readonly M[]) => void
  setComplete: (complete: boolean) => void
}

function trailActions<M>({ source, scope, setMessages, setComplete }: TrailActions<M>) {
  let book: Bookkeeping = { ...FRESH }

  async function readPages(signal: AbortSignal) {
    try {
      let count = TRAIL_PAGE_SIZE

      while (count === TRAIL_PAGE_SIZE) {
        const page = await source.current.read(book.cursor)

        if (signal.aborted) return true

        const last = page.at(-1)

        count = page.length

        if (!isUndefined(last)) {
          book.cursor = source.current.cursorOf(last)
          setMessages((current) => source.current.merge(current, page))
        }
      }

      book.complete = true
      setComplete(true)

      return true
    } catch {
      return signal.aborted
    } finally {
      if (!signal.aborted) book.reading = null
    }
  }

  return {
    wanted: () => book.wanted,
    want: () => {
      book.wanted = true
    },
    load: () => {
      book.wanted = true

      if (book.complete) return Promise.resolve(true)

      book.reading ??= readPages(scope.signal())

      return book.reading
    },
    fold: (messages: readonly M[]) => {
      if (!book.wanted || messages.length === 0) return

      const previews = messages.map(source.current.preview)

      setMessages((current) => source.current.merge(previews, current))
    },
    stale: () => {
      book.complete = false
      setComplete(false)
    },
    abort: () => {
      scope.abort()
      book.reading = null
    },
    reset: () => {
      scope.abort()
      book = { ...FRESH }
      setMessages(() => [])
      setComplete(false)
    },
  }
}

/** One chat's outline trail; see `OutlineTrail`. The actions keep their identity across renders. */
export function useOutlineTrail<M>(source: TrailSource<M>): OutlineTrail<M> {
  const [messages, setMessages] = useState<readonly M[]>([])
  const [complete, setComplete] = useState(false)
  const latest = useLatest(source)
  const scope = useAbortable()
  const [actions] = useState(() =>
    trailActions({ source: latest, scope, setMessages, setComplete }),
  )

  return { messages, complete, ...actions }
}
