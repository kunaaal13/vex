import { isOwnKeyOf } from "@kriyabot/shared/guards"

/**
 * Which files Kriyabot accepts and how each is handled. Pure and browser-safe: the upload route,
 * the engines and the composer all read the same allow-list.
 */

/** How engines treat a file: decides parts, notes and previews. */
export type AttachmentKind = "image" | "pdf" | "text" | "spreadsheet" | "audio" | "video"

/** The allow-list: every MIME type an upload may have, and its kind. Nothing else is stored. */
export const ATTACHMENT_TYPES = {
  "image/png": "image",
  "image/jpeg": "image",
  "image/gif": "image",
  "image/webp": "image",
  "application/pdf": "pdf",
  "text/plain": "text",
  "text/markdown": "text",
  "text/csv": "text",
  "text/tab-separated-values": "text",
  "application/json": "text",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "spreadsheet",
  "application/vnd.ms-excel": "spreadsheet",
  "application/vnd.oasis.opendocument.spreadsheet": "spreadsheet",
  "audio/mpeg": "audio",
  "audio/mp4": "audio",
  "audio/wav": "audio",
  "audio/ogg": "audio",
  "audio/webm": "audio",
  "audio/flac": "audio",
  "video/mp4": "video",
  "video/webm": "video",
  "video/quicktime": "video",
} as const satisfies Readonly<Record<string, AttachmentKind>>

/** File extensions → allowed type, for browsers that send no type or a vague one. */
const BY_EXTENSION = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  flac: "audio/flac",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
} as const satisfies Readonly<Record<string, string>>

/** Spellings browsers use for types the allow-list names differently. */
const ALIASES = {
  "image/jpg": "image/jpeg",
  "text/x-markdown": "text/markdown",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/mp3": "audio/mpeg",
  "audio/x-m4a": "audio/mp4",
  "audio/x-flac": "audio/flac",
} as const satisfies Readonly<Record<string, string>>

/** Types the browser may be given loosely: the extension decides instead. */
const VAGUE = new Set(["", "application/octet-stream", "binary/octet-stream"])

/** Raster images: the only files ever served inline (no HTML, SVG or PDF in the app's origin). */
export const INLINE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
])

/** For a file input's `accept`: every allowed type and extension. */
export const ACCEPT = [
  ...Object.keys(ATTACHMENT_TYPES),
  ...Object.keys(BY_EXTENSION).map((extension) => `.${extension}`),
].join(",")

/** The extension of a file name, lower-case, without the dot ("" when there is none). */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".")

  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

/**
 * The allowed MIME type for an upload, or null when Kriyabot does not take that file. The
 * browser's type wins when it is allowed; a missing or vague one falls back to the extension.
 * Windows sends `.csv` as `application/vnd.ms-excel`, so a `.csv` name settles that case.
 */
export function allowedMime(type: string, name: string): string | null {
  const bare = type.split(";")[0]?.trim().toLowerCase() ?? ""
  const named = isOwnKeyOf(ALIASES, bare) ? ALIASES[bare] : bare
  const extension = extensionOf(name)
  const byExtension = isOwnKeyOf(BY_EXTENSION, extension) ? BY_EXTENSION[extension] : null

  if (byExtension === "text/csv" && named === "application/vnd.ms-excel") return byExtension

  if (VAGUE.has(named)) return byExtension

  return isOwnKeyOf(ATTACHMENT_TYPES, named) ? named : null
}

/** The kind of an allowed MIME type; null for anything outside the allow-list. */
export function attachmentKind(mime: string): AttachmentKind | null {
  return isOwnKeyOf(ATTACHMENT_TYPES, mime) ? ATTACHMENT_TYPES[mime] : null
}

/** Leading bytes that each binary type must start with. Text and other types are not sniffed. */
const MAGIC = {
  "image/png": [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  "image/jpeg": [[0xff, 0xd8, 0xff]],
  "image/gif": [[0x47, 0x49, 0x46, 0x38]],
  "application/pdf": [[0x25, 0x50, 0x44, 0x46, 0x2d]],
} as const satisfies Readonly<Record<string, readonly (readonly number[])[]>>

const startsWith = (bytes: Uint8Array, prefix: readonly number[]) =>
  prefix.every((byte, index) => bytes[index] === byte)

/** WebP is a RIFF container with `WEBP` at byte 8. */
const isWebp = (bytes: Uint8Array) =>
  startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
  startsWith(bytes.subarray(8), [0x57, 0x45, 0x42, 0x50])

/**
 * Whether a file's first bytes agree with its claimed type. Images and PDFs must match their
 * signature; text must have no NUL byte in its first 8 KB. Other kinds are only ever downloaded,
 * so they pass.
 */
export function contentMatches(mime: string, head: Uint8Array): boolean {
  if (mime === "image/webp") return isWebp(head)

  if (isOwnKeyOf(MAGIC, mime)) return MAGIC[mime].some((signature) => startsWith(head, signature))

  if (attachmentKind(mime) === "text") return !head.subarray(0, 8192).includes(0)

  return true
}

/** Characters a stored name may not hold: path separators, controls, quotes, reserved marks. */
// Built from code points so the source holds no raw control characters.
const UNSAFE_NAME = new RegExp(String.raw`[\u0000-\u001f\u007f/\\:*?"<>|]+`, "g")

/** The longest stored file name. */
export const MAX_NAME_LENGTH = 120

/**
 * A file name safe to store, show and write into a workspace: no path, no control characters,
 * no leading dots, at most `MAX_NAME_LENGTH` characters with the extension kept.
 */
export function safeFileName(name: string): string {
  const base = name.split(/[/\\]/).at(-1) ?? ""

  const cleaned = base
    .replace(UNSAFE_NAME, "_")
    .replace(/^[.\s]+/, "")
    .trim()

  if (!cleaned) return "file"

  if (cleaned.length <= MAX_NAME_LENGTH) return cleaned

  const extension = extensionOf(cleaned)
  const tail = extension && extension.length < 10 ? `.${extension}` : ""

  return `${cleaned.slice(0, MAX_NAME_LENGTH - tail.length)}${tail}`
}

/**
 * A `Content-Disposition` header: an ASCII fallback name plus the UTF-8 one (RFC 6266), so no
 * name can break out of the header.
 */
export function contentDisposition(mode: "inline" | "attachment", name: string): string {
  const ascii = safeFileName(name)
    .replace(/[^ -~]/g, "_")
    .replaceAll("'", "_")

  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safeFileName(name))}`
}

/** "820 B", "14 KB", "3.2 MB": a file size for chips and notes. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`

  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
