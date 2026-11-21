/**
 * Tool output cut to what a model reads, with a note saying how much was left out. One rule for
 * every tool that returns remote text. Pure.
 */
export function cutText(text: string, limit: number): string {
  return text.length > limit
    ? `${text.slice(0, limit)}\n… [${text.length - limit} more characters cut]`
    : text
}
