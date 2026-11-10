import { hasKey, isArray, isObject, isString } from "@kriyabot/shared/guards"

/** How much tool output a model sees; the rest is cut with a note. */
export const RESULT_CHAR_LIMIT = 12_000

export interface ToolResultText {
  text: string
  isError: boolean
}

/**
 * An MCP `CallToolResult` as text for the model: text parts joined, other parts as JSON, capped at
 * `RESULT_CHAR_LIMIT`. Pure.
 */
export function mcpResultText(result: unknown, limit: number = RESULT_CHAR_LIMIT): ToolResultText {
  const isError = hasKey(result, "isError") && result.isError === true

  const parts = hasKey(result, "content") && isArray(result.content) ? result.content : [result]

  const text = parts
    .map((part) =>
      isObject(part) && part.type === "text" && isString(part.text)
        ? part.text
        : JSON.stringify(part),
    )
    .join("\n")

  return {
    text:
      text.length > limit
        ? `${text.slice(0, limit)}\n… [${text.length - limit} more characters cut]`
        : text,
    isError,
  }
}
