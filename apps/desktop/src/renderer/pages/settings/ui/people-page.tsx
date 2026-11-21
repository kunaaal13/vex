import { useQuery } from "@tanstack/react-query"
import type { Person } from "@vex/core/usage/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { isUndefined } from "@vex/core/utils/guards"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { PageHeader } from "@/shared/ui/page-header"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import { Switch } from "@/shared/ui/switch"

import { InviteLink } from "./invite-link"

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
            <span className="rounded bg-secondary px-1.5 py-0.5 text-2xs font-medium text-muted-foreground capitalize">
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

/** A person's name for a toast, falling back to their email, then to "this person". */
function nameOf(people: readonly Person[] | null, id: string): string {
  const person = people?.find((candidate) => candidate.id === id)

  if (!person) return "this person"

  return person.name || person.email
}

/** The toast for one change: says who changed and what changed for them. */
function changeMessage(name: string, change: { disabled?: boolean | undefined }): string {
  if (isUndefined(change.disabled)) return `Limit updated for ${name}`

  return change.disabled ? `${name} is paused` : `${name} can use Vex again`
}

/**
 * The owner's view of everyone on this Vex: this month's usage, a monthly turn cap each, and a
 * switch to turn someone off. Owner and admins only (the hub refuses anyone else).
 */
export function PeoplePage({ userId }: { userId: string }) {
  const { actions } = useHubActions()
  const list = useQuery(hubQueries.people(userId))

  const people = list.data ?? null

  const update = useActionMutation({
    mutationFn: actions.setPersonLimit,
    successMessage: (_data, change) => changeMessage(nameOf(people, change.userId), change),
    errorMessage: "Could not update this person",
  })

  return (
    <>
      <PageHeader
        title="People"
        description="Everyone on this Vex, their recent activity, what they used this month, and their monthly limits."
      />
      <SettingsSection title="Invite someone">
        <SettingsCard>
          <InviteLink />
        </SettingsCard>
      </SettingsSection>
      {people === null && list.isError ? (
        <ErrorState
          message="Couldn't load people."
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : null}
      {list.isPending ? <LoadingState>Loading people…</LoadingState> : null}
      {people?.length === 0 ? (
        <EmptyState
          title="No one has signed up yet"
          description="Send the invite link above to add someone."
        />
      ) : null}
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
