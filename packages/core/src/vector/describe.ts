import type { JsonValue } from "@vex/core/protocol/json"
import { describeSchedule } from "@vex/core/routines/schedule"

import { engineName } from "./snapshot"
import {
  isVectorTool,
  type VectorInput,
  type VectorRoutine,
  type VectorToolName,
  parseVectorInput,
} from "./tools"

/** Approval-card text for Vector's tools: what will change, in the user's words. Pure. */

const routineLine = (routine: VectorRoutine) =>
  `• ${routine.name}: ${describeSchedule(routine.schedule)}${routine.paused ? ", starts paused" : ", starts on"}\n  "${routine.prompt}"`

const names = (label: string, items: readonly string[]) =>
  items.length > 0 ? [`${label}: ${items.join(", ")}`] : []

/** Card text per tool, from its parsed arguments; tools left out get no card text. */
type VectorDescribers = { [Name in VectorToolName]?: (input: VectorInput<Name>) => string }

const DESCRIBERS: VectorDescribers = {
  bot_create: (plan) =>
    [
      `New bot: ${plan.name}`,
      `Runs on: ${plan.engine ? engineName(plan.engine) : "your usual engine"}${plan.model ? ` (${plan.model})` : ""}`,
      ...names("Skills", plan.skills),
      ...names("Services", plan.services),
      ...(plan.routines.length > 0 ? ["Routines:", ...plan.routines.map(routineLine)] : []),
      ...names("Starter prompts", plan.starterPrompts),
      "",
      "Role:",
      plan.role,
    ].join("\n"),
  bot_update: (patch) =>
    [
      `Change ${patch.bot}:`,
      ...(patch.name ? [`Name → ${patch.name}`] : []),
      ...(patch.engine ? [`Runs on → ${engineName(patch.engine)}`] : []),
      ...(patch.model ? [`Model → ${patch.model}`] : []),
      ...names("Add skills", patch.addSkills),
      ...names("Remove skills", patch.removeSkills),
      ...names("Switch on", patch.addServices),
      ...names("Switch off", patch.removeServices),
      ...(patch.starterPrompts ? [`Starter prompts → ${patch.starterPrompts.join(" · ")}`] : []),
      ...(patch.role ? ["", "New role:", patch.role] : []),
    ].join("\n"),
  routine_save: (routine) => `${routine.bot}'s routine\n${routineLine(routine)}`,
  routine_control: (call) => {
    const verb = { pause: "Pause", resume: "Resume", run: "Run now" }[call.action]

    return `${verb}: ${call.bot}'s "${call.routine}"`
  },
  skill_create: (skill) => {
    const to = skill.everyBot ? "every bot" : skill.bots.join(", ") || "no bot yet"

    return `New skill for ${to}:\n\n${skill.markdown}`
  },
  bot_delete: (call) =>
    `Delete ${call.bot} with its chats, memory, routines and shared files. This cannot be undone.`,
  routine_delete: (call) => `Delete ${call.bot}'s routine "${call.routine}".`,
  service_connect: (call) =>
    `Connect ${call.service}. You get a sign-in link to open; nothing is shared until you sign in.`,
  service_disconnect: (call) =>
    `Disconnect ${call.service}. Every bot that uses it loses its tools.`,
  template_install: (call) =>
    `Add ${call.template} from the gallery, with its skills, starter prompts and routines (paused).`,
  room_create: (call) => `New room: ${call.name}\nBots: ${call.bots.join(", ")}`,
  room_update: (call) => {
    return [
      `Change the room ${call.room}:`,
      ...(call.name ? [`Name → ${call.name}`] : []),
      ...(call.bots ? [`Bots → ${call.bots.join(", ")}`] : []),
    ].join("\n")
  },
  room_delete: (call) =>
    `Delete the room ${call.room} and its messages. Its bots and their own chats stay.`,
  chats_archive: (call) =>
    `Archive ${call.chats.length} of ${call.bot}'s chats:\n${call.chats.map((chat) => `• ${chat.title}`).join("\n")}`,
  bots_delete: (call) =>
    `Delete ${call.bots.length} bots, each with its chats, memory, routines and files. This cannot be undone.\n${call.bots.map((bot) => `• ${bot}`).join("\n")}`,
  invite_create: (call) =>
    `Create a one-time invite link${call.email ? ` for ${call.email}` : ""}.`,
  cap_set: (call) =>
    `${call.person}: ${call.turnsPerMonth === null ? "no monthly cap" : `${call.turnsPerMonth} turns a month`}`,
  person_turn_off: (call) => {
    return call.off
      ? `Turn ${call.person} off: they cannot sign in and their bots stop until turned back on.`
      : `Turn ${call.person} back on.`
  },
}

/** The card text for a Vector tool, from its parsed arguments. */
function describe<Name extends VectorToolName>(
  name: Name,
  input: VectorInput<Name>,
): string | null {
  const describer = DESCRIBERS[name]

  return describer ? describer(input) : null
}

/** The card text for a Vector call; null for other tools or input that does not parse. */
export function describeVectorCall(name: string, input: JsonValue): string | null {
  if (!isVectorTool(name)) return null

  try {
    return describe(name, parseVectorInput(name, input))
  } catch {
    return null
  }
}
