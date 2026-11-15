/** First-use examples stay out of the way once there is a draft, attachment, chat or load error. */
export function showHomeSuggestions({
  firstRun,
  messageCount,
  draft,
  fileCount,
  hasError,
}: {
  firstRun: boolean
  messageCount: number
  draft: string
  fileCount: number
  hasError: boolean
}): boolean {
  return firstRun && messageCount === 0 && !draft.trim() && fileCount === 0 && !hasError
}
