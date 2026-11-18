import { useQuery } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import type { PermissionEffect, StandingPermission } from "@vex/core/protocol/permissions"
import { errorMessage } from "@vex/core/utils/errors"
import { type FormEvent, useMemo, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Plus, ShieldAlert, ShieldCheck, Trash2 } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

import { RULE_EXAMPLES, RULE_MULTI_TARGET_EXAMPLE } from "../model/rule-examples"

/** Targets shown on one rule row before the rest are counted, so a long list stays one line. */
const MAX_SHOWN_TARGETS = 3

function ownerLabel(rule: StandingPermission, botsById: ReadonlyMap<number, Bot>): string {
  if (rule.scope === "team" || rule.botId === null) return "Everyone"

  return botsById.get(rule.botId)?.name ?? "One assistant"
}

/** What a saved rule is bound to, so the row shows the wall the gate actually holds. */
function BoundTargets({ rule }: { rule: StandingPermission }) {
  if (rule.targetGlobs.length === 0) return null

  const hidden = rule.targetGlobs.length - MAX_SHOWN_TARGETS

  return (
    <>
      {rule.targetGlobs.slice(0, MAX_SHOWN_TARGETS).map((glob) => (
        <Badge key={glob} variant="outline" size="sm" className="max-w-48">
          <span className="truncate" title={glob}>
            {glob}
          </span>
        </Badge>
      ))}
      {hidden > 0 ? (
        <Badge variant="outline" size="sm">
          +{hidden}
        </Badge>
      ) : null}
    </>
  )
}

/**
 * Everyday plain-English Standing Permissions editor. Supports team-wide and bot-specific
 * allow/never rules added via Settings or saved directly from chat.
 */
export function StandingPermissionsPanel({
  userId,
  bot,
}: {
  userId: string
  bot?: Bot | undefined
}) {
  const { actions } = useHubActions()
  const rulesQuery = hubQueries.standingPermissions(userId)
  const rulesList = useQuery(rulesQuery)
  const botsList = useQuery(hubQueries.bots(userId))

  const [policy, setPolicy] = useState("")
  const [effect, setEffect] = useState<PermissionEffect>("allow")
  const [target, setTarget] = useState<string>("team")

  const allBots = botsList.data ?? []
  const botsById = new Map(allBots.map((entry) => [entry.id, entry]))

  const addMutation = useActionMutation({
    mutationFn: () => {
      const trimmed = policy.trim()
      const scopedBotId = target === "team" ? null : bot ? bot.id : Number(target) || null

      return actions.addStandingPermission({
        scope: scopedBotId === null ? "team" : "bot",
        botId: scopedBotId,
        effect,
        policy: trimmed,
        source: "settings",
      })
    },
    onSuccess: () => setPolicy(""),
    errorMessage: "Could not save rule",
  })

  const toggleMutation = useActionMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      actions.updateStandingPermission({ id, enabled }),
    optimistic: {
      queryKey: rulesQuery.queryKey,
      update: (rules: StandingPermission[] | undefined, { id, enabled }) => {
        const next: StandingPermission[] = []

        for (const item of rules ?? []) {
          next.push(item.id === id ? { ...item, enabled } : item)
        }

        return next
      },
    },
    errorMessage: "Could not update rule",
  })

  const deleteMutation = useActionMutation({
    mutationFn: (id: string) => actions.deleteStandingPermission({ id }),
    optimistic: {
      queryKey: rulesQuery.queryKey,
      update: (rules: StandingPermission[] | undefined, id) =>
        (rules ?? []).filter((item) => item.id !== id),
    },
    errorMessage: "Could not remove rule",
  })

  const allRules = rulesList.data ?? []
  const shownRules = bot
    ? allRules.filter((rule) => rule.scope === "team" || rule.botId === bot.id)
    : allRules

  const targetOptions = useMemo(() => {
    const items = [{ value: "team", label: "Everyone" }]

    for (const assistant of botsList.data ?? []) {
      if (assistant.kind === "bot") {
        items.push({ value: String(assistant.id), label: `Just ${assistant.name}` })
      }
    }

    return items
  }, [botsList.data])

  const hasAssistantChoices = targetOptions.length > 1

  function onSubmit(event: FormEvent) {
    event.preventDefault()

    if (policy.trim().length < 2 || addMutation.isPending) return

    addMutation.mutate()
  }

  return (
    <SettingsSection title="Standing rules">
      <div className="grid gap-3">
        <form
          onSubmit={onSubmit}
          className="grid gap-3 rounded-xl border border-border bg-card/40 p-3.5"
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={policy}
              onChange={(event) => setPolicy(event.target.value)}
              placeholder={`e.g. ${RULE_EXAMPLES[effect]}`}
              aria-label="New standing rule"
              maxLength={400}
              className="flex-1"
            />
            <Button type="submit" disabled={policy.trim().length < 2 || addMutation.isPending}>
              <Plus aria-hidden="true" /> Save rule
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              value={effect}
              onValueChange={(value) => {
                if (value === "allow" || value === "deny") setEffect(value)
              }}
              aria-label="Rule effect"
            >
              <SegmentedControlItem value="allow">Always allow</SegmentedControlItem>
              <SegmentedControlItem value="deny">Never allow</SegmentedControlItem>
            </SegmentedControl>

            {bot ? (
              <SegmentedControl
                value={target === "team" ? "team" : "bot"}
                onValueChange={setTarget}
                aria-label="Who this rule applies to"
              >
                <SegmentedControlItem value="team">Everyone</SegmentedControlItem>
                <SegmentedControlItem value="bot">Just {bot.name}</SegmentedControlItem>
              </SegmentedControl>
            ) : hasAssistantChoices ? (
              <Select value={target} onValueChange={setTarget} items={targetOptions}>
                <SelectTrigger size="sm" aria-label="Applies to" className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {targetOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            One rule can name several targets, like &ldquo;{RULE_MULTI_TARGET_EXAMPLE}&rdquo;.
          </p>
        </form>

        {rulesList.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(rulesList.error, "Could not load saved rules.")}
          </p>
        ) : null}

        {shownRules.length === 0 && !rulesList.isPending ? (
          <SettingsEmptyState>
            No saved rules yet. Say things like &ldquo;always allow saving skills&rdquo; or
            &ldquo;never delete files&rdquo; in any chat, or add a rule above.
          </SettingsEmptyState>
        ) : shownRules.length > 0 ? (
          <SettingsCard>
            {shownRules.map((rule) => {
              const isDeny = rule.effect === "deny"

              return (
                <SettingsRow
                  key={rule.id}
                  leading={
                    isDeny ? (
                      <ShieldAlert className="text-destructive" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="text-success" aria-hidden="true" />
                    )
                  }
                  title={rule.policy}
                  description={
                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Badge variant={isDeny ? "error" : "success"} size="sm">
                        {isDeny ? "Never allow" : "Always allow"}
                      </Badge>
                      <Badge variant="secondary" size="sm">
                        {ownerLabel(rule, botsById)}
                      </Badge>
                      <BoundTargets rule={rule} />
                      {rule.source === "conversation" ? (
                        <Badge variant="outline" size="sm">
                          From chat
                        </Badge>
                      ) : null}
                    </span>
                  }
                  control={
                    <>
                      <Switch
                        aria-label={`Enable rule ${rule.policy}`}
                        checked={rule.enabled}
                        disabled={toggleMutation.isPending}
                        onCheckedChange={(checked) =>
                          toggleMutation.mutate({ id: rule.id, enabled: checked })
                        }
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove rule ${rule.policy}`}
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(rule.id)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </>
                  }
                />
              )
            })}
          </SettingsCard>
        ) : null}
      </div>
    </SettingsSection>
  )
}
