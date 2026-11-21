import { Skeleton } from "@/shared/ui/skeleton"
import { ErrorState } from "@/shared/ui/state-view"

/** What an existing chat's transcript area shows: its messages, or why there are none. */
export type TranscriptState = "transcript" | "loading" | "failed" | "empty"

/**
 * A chat with no messages is new only once its replay has answered: before that it is loading,
 * and after a failed replay it is a chat that could not load.
 */
export function transcriptState({
  count,
  replaying,
  failed,
}: {
  count: number
  replaying: boolean
  failed: boolean
}): TranscriptState {
  if (count > 0) return "transcript"

  if (replaying) return "loading"

  if (failed) return "failed"

  return "empty"
}

/** Placeholder lines while the chat's first replay is on its way. */
export function ChatLoading() {
  return (
    <output
      aria-label="Loading the chat"
      className="mx-auto grid w-full max-w-(--app-chat-max-width) flex-1 content-start gap-5 py-6 pr-4 pl-12"
    >
      <Skeleton className="h-9 w-2/5 justify-self-end rounded-lg" />
      <Skeleton className="h-16 w-4/5 rounded-lg" />
      <Skeleton className="h-9 w-1/3 justify-self-end rounded-lg" />
    </output>
  )
}

/** The chat's replay failed, so there is nothing to show yet: why, and a way to try again. */
export function ChatLoadFailed({
  message,
  onRetry,
}: {
  message: string | null
  onRetry: () => void
}) {
  return (
    <div className="mx-auto w-full max-w-(--app-chat-max-width) flex-1 px-4">
      <ErrorState
        message={
          <>This chat could not load. {message ?? "Check your connection, then try again."}</>
        }
        onRetry={onRetry}
      />
    </div>
  )
}
