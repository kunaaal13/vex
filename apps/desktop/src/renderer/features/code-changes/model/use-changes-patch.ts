import type { ChangesPatch } from "@kriyabot/protocol/bot-socket"
import { parsePatchFiles } from "@pierre/diffs"
import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

/** Loads one change set's patches; the replay left them out. */
export type ChangesPatchLoader = (seq: number) => Promise<ChangesPatch>

/** Which diff the panel shows: what one turn changed, or the chat so far. */
export type ChangesScope = "turn" | "chat"

/**
 * One change set's patch for `scope`, parsed into Pierre's per-file diffs. Loaded once per seq
 * (a change set never changes) and kept while the panel reopens.
 */
export function useChangesPatch(
  botId: number,
  seq: number | null,
  scope: ChangesScope,
  load: ChangesPatchLoader,
) {
  const query = useQuery({
    queryKey: ["changes-patch", botId, seq],
    queryFn: () => load(seq ?? 0),
    enabled: seq !== null,
    staleTime: Infinity,
  })

  const patch = scope === "turn" ? query.data?.patch : query.data?.chatPatch

  const files = useMemo(
    () =>
      patch ? parsePatchFiles(patch, `${seq}:${scope}`).flatMap((parsed) => parsed.files) : [],
    [patch, seq, scope],
  )

  return { files, loading: query.isPending && seq !== null, error: query.error }
}
