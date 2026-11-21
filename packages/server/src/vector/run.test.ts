import { expect, test } from "bun:test"

import { Bot } from "@vex/core/bots/schema"
import type { Person } from "@vex/core/usage/schema"
import type { Setup } from "@vex/core/vector/snapshot"

import { runVectorTool, type VectorDeps } from "./run"

const SETUP: Setup = {
  bots: [],
  routines: new Map(),
  lastActive: new Map(),
  rooms: [],
  skills: [],
  services: [],
  enginesReady: [],
  timezone: null,
}

function person(id: string, name: string, role: Person["role"] = "member"): Person {
  return {
    id,
    name,
    email: `${id}@example.test`,
    role,
    createdAt: 0,
    turnsPerMonth: null,
    disabled: false,
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
  }
}

const unused = () => Promise.reject(new Error("not used in this test"))

/** Vector's dependencies with every call failing unless the test supplies it. */
function deps(overrides: Partial<VectorDeps>): VectorDeps {
  return {
    setup: async () => SETUP,
    customModel: async () => null,
    createBot: unused,
    updateBot: unused,
    setBotSkills: unused,
    setBotServers: unused,
    saveSkill: unused,
    setSkillGlobal: unused,
    deleteBot: unused,
    bot: unused,
    connectService: unused,
    disconnectService: unused,
    templates: unused,
    installTemplate: unused,
    createRoom: unused,
    updateRoom: unused,
    deleteRoom: unused,
    diagnostics: unused,
    runners: unused,
    people: unused,
    invite: unused,
    setLimit: unused,
    selfId: "self",
    ...overrides,
  }
}

test("a name two people share turns no one off", async () => {
  const limited: string[] = []
  const result = await runVectorTool(
    deps({
      people: async () => [person("a", "Sam"), person("b", "sam")],
      setLimit: async (userId) => {
        limited.push(userId)
      },
    }),
    "person_turn_off",
    { person: "Sam", off: true },
  )

  expect(result.ok).toBe(false)
  expect(result.output).toContain("More than one person")
  expect(limited).toEqual([])
})

test("an email still picks one of two people with the same name", async () => {
  const limited: string[] = []
  const result = await runVectorTool(
    deps({
      people: async () => [person("a", "Sam"), person("b", "Sam")],
      setLimit: async (userId) => {
        limited.push(userId)
      },
    }),
    "cap_set",
    { person: "b@example.test", turnsPerMonth: 10 },
  )

  expect(result.ok).toBe(true)
  expect(limited).toEqual(["b"])
})

test("the owner's account is never turned off", async () => {
  const limited: string[] = []
  const result = await runVectorTool(
    deps({
      people: async () => [person("owner", "Olive", "owner"), person("self", "Ada", "admin")],
      setLimit: async (userId) => {
        limited.push(userId)
      },
    }),
    "person_turn_off",
    { person: "Olive", off: true },
  )

  expect(result.ok).toBe(false)
  expect(limited).toEqual([])
})

test("a bot whose setup fails after it was created is removed so the plan can be retried", async () => {
  const deleted: number[] = []
  const created = Bot.parse({
    id: 7,
    name: "Scout",
    role: "Find things.",
    avatar: {
      shape: "circle",
      color: "#112233",
      trim: "#445566",
      screen: "#778899",
      antenna: false,
    },
    engineId: "workers-ai",
    model: "@cf/openai/gpt-oss-120b",
    createdAt: 0,
    mcpServerIds: [],
    toolsOff: [],
    skillIds: [],
    runnerId: null,
    starterPrompts: [],
    kind: "bot",
  })
  const result = await runVectorTool(
    deps({
      createBot: async () => created,
      updateBot: () => Promise.reject(new Error("hub restarted")),
      deleteBot: async (botId) => {
        deleted.push(botId)
      },
    }),
    "bot_create",
    { name: "Scout", role: "Find things." },
  )

  expect(result.ok).toBe(false)
  expect(result.output).toContain("hub restarted")
  expect(deleted).toEqual([7])
})
