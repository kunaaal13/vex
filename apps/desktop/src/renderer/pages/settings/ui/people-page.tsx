import { useQuery } from "@tanstack/react-query"
import { errorMessage } from "@vex/core/shared/errors"
import type { Person } from "@vex/core/usage/schema"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Delayed } from "@/shared/ui/delayed"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

import { InviteLink } from "./invite-link"
import { PeopleActivity } from "./people-activity"
import { SettingsHeader } from "./settings-layout"

/** The monthly turn caps the owner picks from; "none" is no cap. */
const CAPS = [
  { value: "none", label: "No limit" },
  { value: "100", label: "100 turns a month" },
  { value: "300", label: "300 turns a month" },
  { value: "1000", label: "1,000 turns a month" },
  { value: "3000", label: "3,000 turns a month" },
]

/** "45.2k" for token counts. */
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })

/** One person: who they are, this month's usage, their cap and whether they are on. */
function PersonRow({
  person,
  self,
  onChange,
}: {
  person: Person
  self: boolean
  onChange: (patch: { turnsPerMonth?: number | null; disabled?: boolean }) => void
}) {
  const cap = person.turnsPerMonth === null ? "none" : String(person.turnsPerMonth)

  const options = CAPS.some((option) => option.value === cap)
    ? CAPS
    : [...CAPS, { value: cap, label: `${cap} turns a month` }]

  const usage = `${person.turns} turns · ${compact.format(person.inputTokens + person.outputTokens)} tokens`

  const over = person.turnsPerMonth !== null && person.turns >= person.turnsPerMonth

  return (
    <SettingsRow
      logo={<>{(person.name || person.email).slice(0, 1)}</>}
      logoShape="round"
      title={
        <span className="flex items-center gap-2">
          {person.name || person.email}
          {person.role && person.role !== "member" ? (
            <span className="rounded bg-secondary px-1.5 py-0.5 text-3xs font-medium text-muted-foreground capitalize">
              {person.role}
            </span>
          ) : null}
          {self ? <span className="text-2xs text-muted-foreground">(you)</span> : null}
        </span>
      }
      description={person.email}
      status={
        <SettingsStatus tone={person.disabled ? "muted" : "success"}>
          {person.disabled ? "Paused" : "Active"} · {usage}
          {over ? " · at the limit" : ""}
        </SettingsStatus>
      }
      control={
        <>
          <Select
            value={cap}
            items={options}
            onValueChange={(value) =>
              onChange({ turnsPerMonth: value === "none" ? null : Number(value) })
            }
          >
            <SelectTrigger
              size="sm"
              className="w-44"
              aria-label={`Monthly limit for ${person.email}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Switch
            aria-label={`Let ${person.email} use Vex`}
            checked={!person.disabled}
            disabled={self}
            onCheckedChange={(on) => onChange({ disabled: !on })}
          />
        </>
      }
    />
  )
}

/**
 * The owner's view of everyone on this Vex: this month's usage, a monthly turn cap each, and a
 * switch to turn someone off. Owner and admins only (the hub refuses anyone else).
 */
export function PeoplePage({ userId }: { userId: string }) {
  const { actions } = useHubActions()
  const list = useQuery(hubQueries.people(userId))

  const update = useActionMutation({
    mutationFn: actions.setPersonLimit,
    successMessage: "Person updated",
    errorMessage: "Could not update person",
  })

  const people = list.data ?? null
  const error = list.error ? errorMessage(list.error, "Could not load people") : null

  return (
    <>
      <SettingsHeader
        title="People"
        description="Everyone in this workspace, their recent activity, what they used this month, and their monthly limits."
      />
      <SettingsSection title="Invite someone">
        <SettingsCard>
          <InviteLink />
        </SettingsCard>
      </SettingsSection>
      {error ? (
        <p role="alert" className="mb-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {list.isPending ? (
        <Delayed>
          <p className="mb-3 text-md text-muted-foreground">Loading…</p>
        </Delayed>
      ) : null}
      {people?.length === 0 ? (
        <SettingsEmptyState>No one has signed up yet.</SettingsEmptyState>
      ) : null}
      <PeopleActivity userId={userId} people={people} />
      {people && people.length > 0 ? (
        <SettingsSection title="Members" count={people.length}>
          <SettingsCard>
            {people.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                self={person.id === userId}
                onChange={(patch) => update.mutate({ userId: person.id, ...patch })}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}
    </>
  )
}
