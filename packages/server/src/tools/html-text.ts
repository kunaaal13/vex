/** HTML → readable text: drops scripts, styles and tags, keeps line structure. Crude but dependency-free. Pure. */
export function htmlToText(html: string): string {
  return html
    .replaceAll(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, "")
    .replaceAll(/<\/(p|div|li|h[1-6]|tr|br|section|article)>|<br\s*\/?>/gi, "\n")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll(/&nbsp;/g, " ")
    .replaceAll(/&amp;/g, "&")
    .replaceAll(/&lt;/g, "<")
    .replaceAll(/&gt;/g, ">")
    .replaceAll(/&quot;/g, '"')
    .replaceAll(/[ \t]+/g, " ")
    .replaceAll(/\n\s*\n+/g, "\n\n")
    .trim()
}
