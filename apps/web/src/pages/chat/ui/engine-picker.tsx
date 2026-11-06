import { engineById, ENGINES } from "@kriyabot/engines/catalog"
import type { Bot, ModelInfo } from "@kriyabot/protocol/hub-socket"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"

type ModelList =
  | { status: "loading" }
  | { status: "ready"; models: ModelInfo[] }
  | { status: "failed"; message: string }

/** Basic engine + model switcher for one bot. Models come live from the provider via the hub. */
export function EnginePicker({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const [engineId, setEngineId] = useState(bot.engineId)
  const [model, setModel] = useState(bot.model)
  const [list, setList] = useState<ModelList>({ status: "loading" })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true

    void (async () => {
      try {
        const models = await actions.listModels(engineId)

        if (current) setList({ status: "ready", models })
      } catch (cause) {
        if (current) {
          setList({
            status: "failed",
            message: cause instanceof Error ? cause.message : "Could not load models",
          })
        }
      }
    })()

    return () => {
      current = false
    }
  }, [actions, engineId])

  function onEngine(next: string) {
    setEngineId(next)
    setList({ status: "loading" })
    setModel(next === bot.engineId ? bot.model : (engineById(next)?.defaultModel ?? ""))
  }

  async function onSave() {
    setError(null)

    try {
      await actions.updateBot({ botId: bot.id, engineId, model })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save")
    }
  }

  const models = list.status === "ready" ? list.models : []
  const known = models.some((option) => option.id === model)

  return (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      <select
        aria-label="Engine"
        value={engineId}
        onChange={(event) => onEngine(event.target.value)}
        className="h-8 rounded-md border bg-transparent px-2 text-xs"
      >
        {ENGINES.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>

      {list.status === "failed" ? (
        <Input
          aria-label="Model"
          value={model}
          onChange={(event) => setModel(event.target.value)}
          className="h-8 w-56 text-xs"
        />
      ) : (
        <select
          aria-label="Model"
          value={model}
          disabled={list.status === "loading"}
          onChange={(event) => setModel(event.target.value)}
          className="h-8 max-w-64 rounded-md border bg-transparent px-2 text-xs"
        >
          {list.status === "loading" ? <option value={model}>Loading models…</option> : null}
          {list.status === "ready" && !known ? (
            <option value={model}>{model || "Pick a model"}</option>
          ) : null}
          {models.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
              {option.toolCalling ? " · tools" : ""}
            </option>
          ))}
        </select>
      )}

      <Button size="sm" variant="outline" disabled={!model} onClick={() => void onSave()}>
        Save
      </Button>
      {list.status === "failed" ? (
        <span className="text-xs text-destructive">{list.message}</span>
      ) : null}
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </div>
  )
}
