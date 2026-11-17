import type { ChatMessage } from "@vex/core/chat/messages"

/** Merges ordered messages, preferring full messages over previews with the same sequence. */
export function mergeChatMessages(
  trail: readonly ChatMessage[],
  messages: readonly ChatMessage[],
): readonly ChatMessage[] {
  if (trail.length === 0) return messages

  if (messages.length === 0) return trail

  const merged: ChatMessage[] = []
  let trailIndex = 0
  let messageIndex = 0

  while (true) {
    const preview = trail[trailIndex]
    const message = messages[messageIndex]

    if (!preview && !message) break

    if (!preview) {
      if (message) merged.push(message)

      messageIndex += 1
    } else if (!message || preview.firstSeq < message.firstSeq) {
      merged.push(preview)
      trailIndex += 1
    } else {
      merged.push(message)
      messageIndex += 1

      if (preview.firstSeq === message.firstSeq) trailIndex += 1
    }
  }

  return merged
}
