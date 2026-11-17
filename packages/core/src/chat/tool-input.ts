import { formatBytes } from "@vex/core/attachments/kinds"
import { HTML_PREVIEW, RENDER_HTML } from "@vex/core/tools/builtin-catalog"
import { hasKey, isObject, isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"

/** Tools whose `html` input the event log keeps only as its size. */
const HTML_INPUTS = new Set([RENDER_HTML.name, HTML_PREVIEW.name])

/**
 * A call's input as the event log keeps it. `render_html`'s HTML is kept once, as the view on its
 * `tool_end`, and `html_preview`'s is only checked, so their starts record only its size.
 */
export function loggedInput(name: string, input: JsonValue): JsonValue {
  if (!HTML_INPUTS.has(name) || !isObject(input) || !hasKey(input, "html")) return input

  const html = isString(input.html) ? input.html : ""

  return { ...input, html: `(${formatBytes(new TextEncoder().encode(html).byteLength)} of HTML)` }
}
