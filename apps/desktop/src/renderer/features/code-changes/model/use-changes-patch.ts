import { useQuery } from "@tanstack/react-query"
import type { ChangesPatch } from "@vex/core/chat/history-schema"

import { useBotAccount } from "@/shared/api/bot-connection"
import { botKeys } from "@/shared/api/bot-keys"

/** Loads one change set's patches; the replay left them out. */
export type ChangesPatchLoader = (seq: number) => Promise<ChangesPatch>

/** Which diff the panel shows: what one turn changed, or the chat so far. */
export type ChangesScope = "turn" | "chat"

/**
 * One change set's files for `scope`, parsed into Pierre's per-file diffs. Loaded once per seq (a
 * change set never changes) and kept while the panel reopens. The parser is imported with the
 * load: the diff viewer is a few hundred kilobytes a chat's first paint never needs.
 */
export function useChangesPatch(
  botId: number,
  seq: number | null,
  scope: ChangesScope,
  load: ChangesPatchLoader,
) {
  const { userId } = useBotAccount()
  const query = useQuery({
    queryKey: botKeys.changesPatch(userId, botId, seq),
    queryFn: async () => {
      const loaded = await load(seq ?? 0)
      const { parsePatchFiles } = await import("@pierre/diffs")
      const parse = (text: string | undefined) =>
        text ? parsePatchFiles(text, `${seq}:${scope}`).flatMap((parsed) => parsed.files) : []

      return { turn: parse(loaded.patch), chat: parse(loaded.chatPatch) }
    },
    enabled: seq !== null,
    staleTime: Infinity,
  })

  return {
    files: query.data?.[scope] ?? [],
    loading: query.isPending && seq !== null,
    error: query.error,
  }
}
