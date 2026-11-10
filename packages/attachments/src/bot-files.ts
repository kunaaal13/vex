import { MAX_ATTACHMENT_BYTES } from "@kriyabot/protocol/attachments"
import { hasKey, isObject, isString } from "@kriyabot/shared/guards"

import { allowedMime, contentMatches, formatBytes, safeFileName } from "./kinds"

/** A file a bot made, checked and ready to store. Pure: no I/O here. */
export interface BotFile {
  name: string
  mime: string
  bytes: ArrayBuffer
}

const text = (input: unknown, key: string): string =>
  isObject(input) && hasKey(input, key) && isString(input[key]) ? input[key] : ""

/** Base64 → bytes; null when it is not valid base64. */
function fromBase64(value: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(value.replace(/\s+/g, "")), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}

/**
 * A `file_create` call's input → the file to store, or why it cannot be. The type comes from the
 * name's extension and must be on the upload allow-list; binary files (`encoding: "base64"`) must
 * start with their type's bytes; at most 25 MiB, like an upload.
 */
export function prepareBotFile(input: unknown): { file: BotFile } | { error: string } {
  const name = safeFileName(text(input, "name"))

  const mime = allowedMime("", name)

  if (!mime) {
    return {
      error: `Cannot share "${name}": use a .txt, .md, .csv, .tsv, .json, .xlsx, .pdf, .png, .jpg, .gif or .webp name.`,
    }
  }

  const content = text(input, "content")

  const base64 = text(input, "encoding") === "base64"

  const bytes = base64 ? fromBase64(content) : new TextEncoder().encode(content)

  if (!bytes) return { error: "The content is not valid base64." }

  if (bytes.byteLength === 0) return { error: "The file is empty." }

  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    return { error: `The file is ${formatBytes(bytes.byteLength)}; the limit is 25 MB.` }
  }

  if (!contentMatches(mime, bytes.subarray(0, 8192))) {
    return { error: `The content is not a valid ${mime} file.` }
  }

  return { file: { name, mime, bytes: bytes.slice().buffer } }
}
