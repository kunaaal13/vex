import type { Person } from "@kriyabot/auth/usage"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link } from "@tanstack/react-router"
import { UserPlus } from "lucide-react"
import { useCallback, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { useRunOnce } from "@/shared/hooks/use-run-once"
import { Button } from "@/shared/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsEmptyState, SettingsRow } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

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
  const usage = `${person.turns} turns · ${compact.format(person.inputTokens + person.outputTokens)} tokens this month`
  const over = person.turnsPerMonth !== null && person.turns >= person.turnsPerMonth

  return (
    <SettingsRow
      leading={
        <span className="grid size-6 place-items-center rounded-full bg-secondary text-2xs font-semibold uppercase">
          {(person.name || person.email).slice(0, 1)}
        </span>
      }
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
      description={`${person.email} · ${usage}${over ? " · at the limit" : ""}`}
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
            aria-label={`${person.email} can use Kriya`}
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
 * The owner's view of everyone on this Kriya: this month's usage, a monthly turn cap each, and a
 * switch to turn someone off. Owner and admins only (the hub refuses anyone else).
 */
export function PeoplePage({ userId }: { userId: string }) {
  const { actions } = useHub()
  const [people, setPeople] = useState<Person[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setPeople(await actions.listPeople())
      setError(null)
    } catch (cause) {
      setError(errorMessage(cause, "Could not load people"))
    }
  }, [actions])

  useRunOnce(() => void load())

  async function change(
    person: Person,
    patch: { turnsPerMonth?: number | null; disabled?: boolean },
  ) {
    try {
      await actions.setPersonLimit({ userId: person.id, ...patch })
      await load()
    } catch (cause) {
      setError(errorMessage(cause, "Could not save the change"))
    }
  }

  return (
    <>
      <SettingsHeader
        title="People"
        description="Everyone on this Kriya, what they used this month, and their limits. A person at their limit gets a message instead of a reply until the month resets."
        action={
          <Button variant="outline" size="sm" render={<Link to="/settings/invite" />}>
            <UserPlus aria-hidden="true" />
            Invite
          </Button>
        }
      />
      {error ? (
        <p role="alert" className="mb-3 text-md text-destructive">
          {error}
        </p>
      ) : null}
      {people?.length === 0 ? (
        <SettingsEmptyState>No one has signed up yet.</SettingsEmptyState>
      ) : null}
      {people && people.length > 0 ? (
        <SettingsCard>
          {people.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              self={person.id === userId}
              onChange={(patch) => void change(person, patch)}
            />
          ))}
        </SettingsCard>
      ) : null}
    </>
  )
}
