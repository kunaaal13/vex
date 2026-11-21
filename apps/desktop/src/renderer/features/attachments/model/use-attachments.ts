import { ACCEPT, allowedMime, attachmentKind, formatBytes } from "@vex/core/attachments/kinds"
import { AttachmentRef, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "@vex/core/attachments/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { isDefined } from "@vex/core/utils/guards"
import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react"
import { z } from "zod"

import { useLatest } from "@/shared/hooks/use-latest"
import { readWithLegacy } from "@/shared/lib/legacy-keys"
import { pastedFileName } from "@/shared/lib/long-paste"
import { toast } from "@/shared/ui/toast"

/** Where one file is on its way to being attached. */
export type AttachmentStatus = "uploading" | "done" | "failed"

/** A file in the composer: uploading, uploaded (`ref` set) or failed (`error` set). */
export interface PendingAttachment {
  /** Local key for lists and actions; not the server id. */
  key: string
  name: string
  size: number
  mime: string
  /** An object URL for image previews, revoked when the file leaves the composer. */
  previewUrl: string | null
  status: AttachmentStatus
  /** Upload progress, 0 to 1. */
  progress: number
  error: string | null
  /** The server's reference once uploaded: what `send` takes. */
  ref: AttachmentRef | null
}

/** What `useAttachments` returns: the files, their refs, and handlers to wire into a composer. */
export interface Attachments {
  items: PendingAttachment[]
  /** The uploaded files' references, in order, for `send(text, refs)`. */
  refs: AttachmentRef[]
  /** True while any file is still uploading: hold the send until it is false. */
  uploading: boolean
  /** The last problem adding files (too many, too large, wrong type), in plain words. */
  error: string | null
  dismissError: () => void
  add: (files: Iterable<File> | ArrayLike<File> | null | undefined) => void
  remove: (key: string) => void
  retry: (key: string) => void
  /** Empties the composer's files after a send (uploads stay stored on the server). */
  clear: (keys?: readonly string[]) => void
  /** Opens the hidden file input (`inputProps`): wire it to a paperclip button. */
  openPicker: () => void
  /** Spread on a hidden `<input>` rendered once near the composer. */
  inputProps: {
    ref: (element: HTMLInputElement | null) => void
    type: "file"
    multiple: true
    accept: string
    hidden: true
    tabIndex: -1
    onChange: (event: ChangeEvent<HTMLInputElement>) => void
  }
  /** Spread on the composer's text field (or its wrapper): pasted files are attached. */
  onPaste: (event: ClipboardEvent<HTMLElement>) => void
  /**
   * The composer's `onLongPaste`: attaches a long paste as a `.txt` file. False when this
   * conversation cannot take one (type, count or size), so the text is pasted as text.
   */
  addPastedText: (text: string) => boolean
  /** Spread on the drop area (the composer or the whole chat). */
  dropProps: {
    onDragEnter: (event: DragEvent<HTMLElement>) => void
    onDragOver: (event: DragEvent<HTMLElement>) => void
    onDragLeave: (event: DragEvent<HTMLElement>) => void
    onDrop: (event: DragEvent<HTMLElement>) => void
  }
  /** True while files are dragged over the drop area: show a drop hint. */
  dragging: boolean
}

const WRONG_TYPE =
  "Attach an image, PDF, text, CSV, Markdown, JSON, spreadsheet, audio or video file."

/** The body the server sends with a refused upload. */
const UploadFailure = z.object({ error: z.string() })

/** The server's `{ error }` text from a failed upload, or a plain fallback. */
function uploadError(status: number, serverError: string | undefined, name: string): string {
  if (isDefined(serverError)) return serverError

  if (status === 401) return "Your session ended. Sign in again, then attach the file."

  if (status === 413) return `${name} is over ${formatBytes(MAX_ATTACHMENT_BYTES)}.`

  return `Could not upload ${name}. Check your connection and try again.`
}

/**
 * Uploads one file to `POST /api/attachments` with progress. XHR, not fetch: fetch cannot
 * report upload progress in most browsers.
 */
function upload(file: File, mime: string, onProgress: (fraction: number) => void) {
  const request = new XMLHttpRequest()

  const done = new Promise<AttachmentRef>((resolve, reject) => {
    request.open("POST", `/api/attachments?name=${encodeURIComponent(file.name)}`)
    request.setRequestHeader("Content-Type", mime)
    request.responseType = "json"
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total)
    })
    request.addEventListener("load", () => {
      const parsed = AttachmentRef.safeParse(request.response)

      if (request.status === 201 && parsed.success) {
        resolve(parsed.data)

        return
      }

      const failure = UploadFailure.safeParse(request.response)

      reject(new Error(uploadError(request.status, failure.data?.error, file.name)))
    })
    request.addEventListener("error", () =>
      reject(new Error(`Could not upload ${file.name}. Check your connection and try again.`)),
    )
    request.addEventListener("abort", () => reject(new Error("Upload cancelled.")))
    request.send(file)
  })

  return { done, abort: () => request.abort() }
}

/** Why a file cannot be attached, or null when it can. */
function rejectReason(file: File, mime: string | null): string | null {
  if (!mime) return `Vex cannot take ${file.name}. ${WRONG_TYPE}`

  if (file.size === 0) return `${file.name} is empty.`

  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `${file.name} is ${formatBytes(file.size)}. Attach files up to ${formatBytes(MAX_ATTACHMENT_BYTES)}.`
  }

  return null
}

/** Set once the long-paste hint has been shown, so it shows only the first time. */
const LONG_PASTE_HINT_KEY = "vex-hint:long-paste"

/** Shows the long-paste hint the first time a paste becomes a file in this browser. */
function hintLongPaste() {
  try {
    if (readWithLegacy(LONG_PASTE_HINT_KEY, window.localStorage)) return

    window.localStorage.setItem(LONG_PASTE_HINT_KEY, "1")
  } catch {
    // Storage blocked: the hint shows each time rather than never.
  }

  toast("Long paste added as a file", { description: "⌘⇧V pastes it as text instead." })
}

const hasFiles = (event: DragEvent<HTMLElement>) => event.dataTransfer.types.includes("Files")

/**
 * The composer's attached files: pick, paste or drop them, each uploads at once with progress,
 * and `refs` holds the uploaded ones for `send`. Limits (10 files, 25 MB each, allowed types) are
 * checked before uploading, with errors in plain words.
 */
export function useAttachments({
  accept = ACCEPT,
}: {
  /**
   * The types this bot can use: `attachmentSupport(engineId, model).accept`. Files outside it are
   * refused before upload. Defaults to every allowed type.
   */
  accept?: string
} = {}): Attachments {
  const [items, setItems] = useState<PendingAttachment[]>([])
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement | null>(null)
  const files = useRef(new Map<string, File>())
  const aborts = useRef(new Map<string, () => void>())
  /** The live upload attempt per key: a retry replaces it and the older attempt stops applying. */
  const attempts = useRef(new Map<string, symbol>())
  const count = useRef(0)
  const dragDepth = useRef(0)

  const patch = useCallback((key: string, change: Partial<PendingAttachment>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)))
  }, [])

  const start = useCallback(
    (key: string, file: File, mime: string) => {
      const attempt = Symbol(key)

      attempts.current.set(key, attempt)
      aborts.current.get(key)?.()

      // A cancelled or retried file keeps its key, so an older upload's late progress, failure or
      // success must not overwrite the state the current attempt owns.
      const current = () => attempts.current.get(key) === attempt
      const { done, abort } = upload(file, mime, (progress) => {
        if (current()) patch(key, { progress })
      })

      aborts.current.set(key, abort)
      done
        .then((ref) => {
          if (!current()) return undefined

          return patch(key, { status: "done", progress: 1, ref, error: null })
        })
        .catch((cause: unknown) => {
          const failure = errorMessage(cause, "Upload failed.")

          if (current()) patch(key, { status: "failed", error: failure })
        })
        .finally(() => {
          if (!current()) return

          aborts.current.delete(key)
          attempts.current.delete(key)
        })
    },
    [patch],
  )

  const add = useCallback(
    (incoming: Iterable<File> | ArrayLike<File> | null | undefined) => {
      const list = incoming ? Array.from(incoming) : []

      if (list.length === 0) return

      const room = MAX_ATTACHMENTS - count.current
      const problems: string[] = []

      if (list.length > room) {
        problems.push(`Attach at most ${MAX_ATTACHMENTS} files to one message.`)
      }

      const added = list.slice(0, Math.max(room, 0)).flatMap((file): PendingAttachment[] => {
        const mime = allowedMime(file.type, file.name)
        const usable = mime !== null && accept.split(",").includes(mime)

        const reason =
          rejectReason(file, mime) ?? (usable ? null : `This bot cannot read ${file.name}.`)

        if (reason || !mime) {
          problems.push(reason ?? WRONG_TYPE)

          return []
        }

        const key = crypto.randomUUID()
        const image = attachmentKind(mime) === "image"

        files.current.set(key, file)
        start(key, file, mime)

        return [
          {
            key,
            name: file.name,
            size: file.size,
            mime,
            previewUrl: image ? URL.createObjectURL(file) : null,
            status: "uploading",
            progress: 0,
            error: null,
            ref: null,
          },
        ]
      })

      count.current += added.length
      setError(problems[0] ?? null)
      setItems((current) => [...current, ...added])
    },
    [accept, start],
  )

  const forget = useCallback((item: PendingAttachment) => {
    aborts.current.get(item.key)?.()
    aborts.current.delete(item.key)
    // Dropping the attempt stops the aborted upload's rejection from patching a removed file.
    attempts.current.delete(item.key)
    files.current.delete(item.key)

    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
  }, [])

  const remove = useCallback(
    (key: string) => {
      const item = items.find((candidate) => candidate.key === key)

      if (!item) return

      forget(item)
      count.current -= 1
      setItems((current) => current.filter((candidate) => candidate.key !== key))
    },
    [items, forget],
  )

  const retry = useCallback(
    (key: string) => {
      const file = files.current.get(key)
      const item = items.find((candidate) => candidate.key === key)

      if (!file || !item) return

      patch(key, { status: "uploading", progress: 0, error: null })
      start(key, file, item.mime)
    },
    [items, patch, start],
  )

  const latest = useLatest(items)

  const clear = useCallback(
    (keys?: readonly string[]) => {
      const removed = latest.current.filter((item) => !keys || keys.includes(item.key))
      const remaining = latest.current.filter((item) => !removed.includes(item))

      for (const item of removed) forget(item)

      count.current = remaining.length
      setItems(remaining)
      setError(null)
    },
    [latest, forget],
  )

  // Leaving the page stops uploads and frees the previews.

  useEffect(
    () => () => {
      for (const item of latest.current) forget(item)
    },
    [forget, latest],
  )

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLElement>) => {
      const pasted = Array.from(event.clipboardData.files)

      if (pasted.length === 0) return

      // Files only: pasted text keeps its normal path into the field.
      event.preventDefault()
      add(pasted)
    },
    [add],
  )

  const addPastedText = useCallback(
    (text: string) => {
      const file = new File([text], pastedFileName(new Date()), { type: "text/plain" })
      const fits = count.current < MAX_ATTACHMENTS && file.size <= MAX_ATTACHMENT_BYTES

      if (!fits || !accept.split(",").includes("text/plain")) return false

      add([file])
      hintLongPaste()

      return true
    },
    [accept, add],
  )

  const dropProps = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (!hasFiles(event)) return

      event.preventDefault()
      dragDepth.current += 1
      setDragging(true)
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!hasFiles(event)) return

      event.preventDefault()
      event.dataTransfer.dropEffect = "copy"
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!hasFiles(event)) return

      dragDepth.current = Math.max(0, dragDepth.current - 1)

      if (dragDepth.current === 0) setDragging(false)
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (!hasFiles(event)) return

      event.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      add(event.dataTransfer.files)
    },
  }

  return {
    items,
    refs: items.flatMap((item) => (item.ref ? [item.ref] : [])),
    uploading: items.some((item) => item.status === "uploading"),
    error,
    dismissError: () => setError(null),
    add,
    remove,
    retry,
    clear,
    openPicker: () => input.current?.click(),
    inputProps: {
      ref: (element) => {
        input.current = element
      },
      type: "file",
      multiple: true,
      accept,
      hidden: true,
      tabIndex: -1,
      onChange: (event) => {
        add(event.target.files)
        // The same file can be picked again after it is removed.
        event.target.value = ""
      },
    },
    onPaste,
    addPastedText,
    dropProps,
    dragging,
  }
}
