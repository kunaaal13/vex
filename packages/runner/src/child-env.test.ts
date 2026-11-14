import { expect, test } from "bun:test"

import { childEnvironment } from "./child-env"

test("childEnvironment keeps the computer's basics and drops runtime switches and API keys", () => {
  const env = childEnvironment(
    {
      PATH: "/usr/bin",
      HOME: "/Users/me",
      SSH_AUTH_SOCK: "/tmp/agent",
      NODE_OPTIONS: "--inspect",
      ELECTRON_RUN_AS_NODE: "1",
      VEX_URL: "https://vex.example",
      KRIYABOT_URL: "https://kriya.example",
      ANTHROPIC_API_KEY: "sk-ant-x",
      OPENAI_API_KEY: "sk-x",
      UNSET: undefined,
    },
    { CODEX_PATH: "/bin/codex" },
  )

  expect(env).toEqual({
    PATH: "/usr/bin",
    HOME: "/Users/me",
    SSH_AUTH_SOCK: "/tmp/agent",
    CODEX_PATH: "/bin/codex",
  })
})

test("childEnvironment lets the launcher add back what the adapter itself needs", () => {
  expect(childEnvironment({ ELECTRON_RUN_AS_NODE: "1" }, { ELECTRON_RUN_AS_NODE: "1" })).toEqual({
    ELECTRON_RUN_AS_NODE: "1",
  })
})
