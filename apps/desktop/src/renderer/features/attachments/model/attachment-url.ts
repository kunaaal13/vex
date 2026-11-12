/** Where the browser reads an attachment: inline for image previews, or as a download. */
export function attachmentUrl(id: string, download = false): string {
  return download ? `/api/attachments/${id}?download=1` : `/api/attachments/${id}`
}
