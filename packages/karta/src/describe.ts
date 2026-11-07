import { describeSchedule } from "@kriyabot/routines/schedule"

import { engineName } from "./snapshot"
import { isKartaTool, type KartaRoutine, KartaInputs } from "./tools"

/** Approval-card text for Karta's tools: what will change, in the user's words. Pure. */

const routineLine = (routine: KartaRoutine) =>
  `• ${routine.name}: ${describeSchedule(routine.schedule)}${routine.paused ? ", starts paused" : ", starts on"}\n  "${routine.prompt}"`

const names = (label: string, items: readonly string[]) =>
  items.length > 0 ? [`${label}: ${items.join(", ")}`] : []

/** The card text for a Karta call; null for other tools or input that does not parse. */
export function describeKartaCall(name: string, input: unknown): string | null {
  try {
    return describe(name, input)
  } catch {
    return null
  }
}

function describe(name: string, input: unknown): string | null {
  if (!isKartaTool(name)) return null

  switch (name) {
    case "bot_create": {
      const plan = KartaInputs.bot_create.safeParse(input)

      if (!plan.success) return null

      const { data } = plan

      return [
        `New bot: ${data.name}`,
        `Runs on: ${data.engine ? engineName(data.engine) : "your usual engine"}${data.model ? ` (${data.model})` : ""}`,
        ...names("Skills", data.skills),
        ...names("Services", data.services),
        ...(data.routines.length > 0 ? ["Routines:", ...data.routines.map(routineLine)] : []),
        ...names("Starter prompts", data.starterPrompts),
        "",
        "Role:",
        data.role,
      ].join("\n")
    }

    case "bot_update": {
      const patch = KartaInputs.bot_update.safeParse(input)

      if (!patch.success) return null

      const { data } = patch

      return [
        `Change ${data.bot}:`,
        ...(data.name ? [`Name → ${data.name}`] : []),
        ...(data.engine ? [`Runs on → ${engineName(data.engine)}`] : []),
        ...(data.model ? [`Model → ${data.model}`] : []),
        ...names("Add skills", data.addSkills),
        ...names("Remove skills", data.removeSkills),
        ...names("Switch on", data.addServices),
        ...names("Switch off", data.removeServices),
        ...(data.starterPrompts ? [`Starter prompts → ${data.starterPrompts.join(" · ")}`] : []),
        ...(data.role ? ["", "New role:", data.role] : []),
      ].join("\n")
    }

    case "routine_save": {
      const routine = KartaInputs.routine_save.safeParse(input)

      return routine.success ? `${routine.data.bot}'s routine\n${routineLine(routine.data)}` : null
    }

    case "routine_control": {
      const call = KartaInputs.routine_control.safeParse(input)

      if (!call.success) return null

      const verb = { pause: "Pause", resume: "Resume", run: "Run now" }[call.data.action]

      return `${verb}: ${call.data.bot}'s "${call.data.routine}"`
    }

    case "skill_create": {
      const skill = KartaInputs.skill_create.safeParse(input)

      if (!skill.success) return null

      const to = skill.data.everyBot ? "every bot" : skill.data.bots.join(", ") || "no bot yet"

      return `New skill for ${to}:\n\n${skill.data.markdown}`
    }

    case "bot_delete": {
      const call = KartaInputs.bot_delete.safeParse(input)

      return call.success
        ? `Delete ${call.data.bot} with its chats, memory, routines and shared files. This cannot be undone.`
        : null
    }

    case "routine_delete": {
      const call = KartaInputs.routine_delete.safeParse(input)

      return call.success ? `Delete ${call.data.bot}'s routine "${call.data.routine}".` : null
    }

    case "service_connect": {
      const call = KartaInputs.service_connect.parse(input)

      return `Connect ${call.service}. You get a sign-in link to open; nothing is shared until you sign in.`
    }

    case "service_disconnect": {
      const call = KartaInputs.service_disconnect.parse(input)

      return `Disconnect ${call.service}. Every bot that uses it loses its tools.`
    }

    case "template_install": {
      const call = KartaInputs.template_install.parse(input)

      return `Add ${call.template} from the gallery, with its skills, starter prompts and routines (paused).`
    }

    case "room_create": {
      const call = KartaInputs.room_create.parse(input)

      return `New room: ${call.name}\nBots: ${call.bots.join(", ")}`
    }

    case "room_update": {
      const call = KartaInputs.room_update.parse(input)

      return [
        `Change the room ${call.room}:`,
        ...(call.name ? [`Name → ${call.name}`] : []),
        ...(call.bots ? [`Bots → ${call.bots.join(", ")}`] : []),
      ].join("\n")
    }

    case "room_delete": {
      const call = KartaInputs.room_delete.parse(input)

      return `Delete the room ${call.room} and its messages. Its bots and their own chats stay.`
    }

    case "chats_archive": {
      const call = KartaInputs.chats_archive.parse(input)

      return `Archive ${call.chats.length} of ${call.bot}'s chats:\n${call.chats.map((chat) => `• ${chat.title}`).join("\n")}`
    }

    case "bots_delete": {
      const call = KartaInputs.bots_delete.parse(input)

      return `Delete ${call.bots.length} bots, each with its chats, memory, routines and files. This cannot be undone.\n${call.bots.map((bot) => `• ${bot}`).join("\n")}`
    }

    case "invite_create": {
      const call = KartaInputs.invite_create.parse(input)

      return `Create a one-time invite link${call.email ? ` for ${call.email}` : ""}.`
    }

    case "cap_set": {
      const call = KartaInputs.cap_set.parse(input)

      return `${call.person}: ${call.turnsPerMonth === null ? "no monthly cap" : `${call.turnsPerMonth} turns a month`}`
    }

    case "person_turn_off": {
      const call = KartaInputs.person_turn_off.parse(input)

      return call.off
        ? `Turn ${call.person} off: they cannot sign in and their bots stop until turned back on.`
        : `Turn ${call.person} back on.`
    }

    default:
      return null
  }
}
