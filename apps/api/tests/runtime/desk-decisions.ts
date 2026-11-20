import assert from "node:assert/strict"

import { ThreadReplay } from "@vex/core/chat/history-schema"
import { DeskCard, type PostDeskCardInput } from "@vex/core/desk/schema"
import { Response } from "miniflare"
import { z } from "zod"

import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

const USER = "user_desk_decisions"
const MODEL_REPLY = "Fixture follow-up answer."
const FALLBACK_REPLY = "Could not post the decision. The user still needs to review the summary."
const WHY_RECOMMENDED = "Low risk without delaying the fix."
const OPTIONS = [
  {
    label: "Ship today",
    impact: "Fix now and accept a small regression risk. [[DECISION_FOLLOW_UP]]",
  },
  {
    label: "Ship tomorrow",
    impact: "Fix tomorrow with no regression risk, one day late. [[DECISION_FOLLOW_UP]]",
  },
  {
    label: "Hold for review",
    impact: "Hold for review, keep the change local, one hour of review. [[DECISION_FOLLOW_UP]]",
  },
] as const
const ORDINARY_ACTION_PROMPT = "Acknowledge the weekly note. [[ORDINARY_FOLLOW_UP]]"
const FOLLOW_UP_DEADLINE_MS = 10_000

const ActResult = z.object({
  botId: z.int(),
  threadId: z.int(),
  turnId: z.int().nullable(),
})

/** A local model Worker that chooses a reply from markers in the latest user message. */
function deskModelScript(decision: PostDeskCardInput, ordinary: PostDeskCardInput): string {
  return `import { WorkerEntrypoint } from "cloudflare:workers"

const DECISION_POST = ${JSON.stringify(decision)}
const ORDINARY_POST = ${JSON.stringify(ordinary)}
const MODEL_REPLY = ${JSON.stringify(MODEL_REPLY)}
const FALLBACK_REPLY = ${JSON.stringify(FALLBACK_REPLY)}

function textReply(content) {
  return Response.json({
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
  })
}

function toolReply(name, args) {
  return Response.json({
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "call_" + name, type: "function", function: { name, arguments: JSON.stringify(args) } }]
      },
      finish_reason: "tool_calls"
    }],
    usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
  })
}

export class Model extends WorkerEntrypoint {
  models() { return [] }
  run(_model, input) {
    const messages = input.messages ?? []
    const answeredTool = messages.some((message) => message.role === "tool")
    const latestUser = messages.findLast((message) => message.role === "user")
    const raw = latestUser?.content ?? ""
    const content = typeof raw === "string" ? raw : JSON.stringify(raw)

    if (content.includes("[[INVALID_DECISION]]")) {
      const invalid = { ...DECISION_POST, decision: { ...DECISION_POST.decision, options: [DECISION_POST.decision.options[0], DECISION_POST.decision.options[0]] } }
      return answeredTool ? textReply(FALLBACK_REPLY) : toolReply("desk_post", invalid)
    }
    if (!answeredTool && content.includes("[[DECISION_CARD]]")) return toolReply("desk_post", DECISION_POST)
    if (!answeredTool && content.includes("[[ORDINARY_CARD]]")) return toolReply("desk_post", ORDINARY_POST)
    return textReply(MODEL_REPLY)
  }
}
`
}

async function connect(
  worker: Awaited<ReturnType<typeof startWorker>>["worker"],
  path: string,
  authorization: string,
): Promise<RuntimeSocket> {
  const response = await worker.fetch(`${FIXTURE.origin}/agents/${path}`, {
    headers: { Authorization: authorization, Origin: FIXTURE.origin, Upgrade: "websocket" },
    redirect: "manual",
  })

  if (response.status !== 101) throw new Error(`${path}: ${await response.text()}`)

  const socket = response.webSocket

  assert.ok(socket)
  socket.accept()

  return socket
}

/** Polls a real thread until the turn ends, failing on an error event. */
async function waitForDone(socket: RuntimeSocket, threadId: number, turnId?: number) {
  const deadline = Date.now() + FOLLOW_UP_DEADLINE_MS

  while (Date.now() < deadline) {
    const replay = await callSocket(socket, crypto.randomUUID(), "subscribe", [
      { threadId, fromSeq: 0 },
    ])

    assert.equal(replay.success, true, replay.error ?? "subscribe failed")
    const events = ThreadReplay.parse(replay.result).events
    const failure = events.find((record) => record.event.type === "error")

    assert.equal(failure, undefined, JSON.stringify(failure))
    const done = events.find(
      (record) =>
        record.event.type === "done" && (turnId === undefined || record.turnId === turnId),
    )

    if (done) return { turnId: done.turnId, events }

    await Bun.sleep(25)
  }

  throw new Error(`No completed turn seen in thread ${threadId}`)
}

async function fetchCard(hub: RuntimeSocket, cardId: string): Promise<DeskCard> {
  const desk = await callSocket(hub, crypto.randomUUID(), "desk")

  assert.equal(desk.success, true, desk.error ?? "desk failed")
  const card = z
    .array(DeskCard)
    .parse(desk.result)
    .find((entry) => entry.id === cardId)

  assert.ok(card, `Desk card ${cardId} is missing`)

  return card
}

/**
 * Runs a decision card end to end through a real Worker: a background routine posts it, the user
 * picks the recommended option once, and ordinary Desk actions keep their old records.
 */
export async function checkDeskDecisions(directory: string) {
  const decisionPost = {
    title: "Staging build is red",
    why: "Routine: watch the staging build. [[DECISION_CARD]]",
    found: "The last three builds failed on the same flaky test.",
    sources: [],
    actions: [],
    decision: {
      options: OPTIONS.map((option) => ({ label: option.label, impact: option.impact })),
      recommended: 2,
      whyRecommended: WHY_RECOMMENDED,
    },
  } satisfies PostDeskCardInput
  const ordinaryPost = {
    title: "Weekly note",
    why: "Routine: weekly check. [[ORDINARY_CARD]]",
    found: "Nothing new this week.",
    sources: [],
    actions: [{ label: "Acknowledge", prompt: ORDINARY_ACTION_PROMPT }],
  } satisfies PostDeskCardInput
  const { mf, worker, db, outbound, backgroundErrors } = await startWorker(directory, {
    plan: "plan_unconfigured_fixture",
    reply: MODEL_REPLY,
    modelScript: deskModelScript(decisionPost, ordinaryPost),
    async respond(request) {
      return request.url === "https://models.dev/api.json" ? Response.json({}) : null
    },
  })
  const sockets: RuntimeSocket[] = []

  try {
    await seedOwnerSession(db, { userId: USER, email: FIXTURE.email, token: FIXTURE.token })
    const authorization = `Bearer ${FIXTURE.token}`
    const hub = await connect(worker, `user-hub/${USER}`, authorization)
    const bots = await callSocket(hub, "desk-bots", "listBots")

    assert.equal(bots.success, true, bots.error ?? "listBots failed")
    const vector = z
      .array(z.object({ id: z.int(), kind: z.string() }))
      .parse(bots.result)
      .find((bot) => bot.kind === "vector")

    assert.ok(vector)

    const chat = await connect(worker, `bot-agent/${USER}:${vector.id}`, authorization)

    sockets.push(hub, chat)

    const saveRoutine = async (name: string, prompt: string) => {
      const saved = await callSocket(chat, crypto.randomUUID(), "saveRoutine", [
        {
          name,
          prompt,
          schedule: { kind: "daily", time: "09:00" },
          timezone: "UTC",
        },
      ])

      assert.equal(saved.success, true, saved.error ?? "saveRoutine failed")

      return z.object({ id: z.int(), threadId: z.int() }).parse(saved.result)
    }
    const runRoutine = async (routineId: number, threadId: number) => {
      const started = await callSocket(chat, crypto.randomUUID(), "runRoutineNow", [
        { id: routineId },
      ])

      assert.equal(started.success, true, started.error ?? "runRoutineNow failed")
      assert.deepEqual(z.object({ threadId: z.int() }).parse(started.result), { threadId })

      return waitForDone(chat, threadId)
    }

    // The background routine starts and finishes before the Desk is read or acted on.
    const decisionRoutine = await saveRoutine(
      "Decision watch",
      "Post the decision card. [[DECISION_CARD]]",
    )
    const decisionRun = await runRoutine(decisionRoutine.id, decisionRoutine.threadId)
    const posted = decisionRun.events.filter(
      (record) =>
        record.turnId === decisionRun.turnId &&
        record.event.type === "tool_start" &&
        record.event.name === "desk_post",
    )

    assert.equal(posted.length, 1, "The routine must post exactly one Desk card")

    const desk = await callSocket(hub, "desk-after-routine", "desk")

    assert.equal(desk.success, true, desk.error ?? "desk failed")
    const decisionCard = z
      .array(DeskCard)
      .parse(desk.result)
      .find((card) => card.turnId === decisionRun.turnId && card.status === "open")

    assert.ok(decisionCard, "The routine's decision card must be open on the Desk")
    assert.equal(decisionCard.actions.length, OPTIONS.length)
    assert.deepEqual(
      decisionCard.actions.map((action) => action.label),
      OPTIONS.map((option) => option.label),
    )
    assert.deepEqual(
      decisionCard.actions.map((action) => action.prompt),
      OPTIONS.map((option) => option.impact),
      "Each option's impact is stored as its action prompt",
    )
    assert.ok(
      decisionCard.actions.every((action) => action.decision !== undefined),
      "Each option carries its decision record",
    )
    assert.ok(
      decisionCard.actions.every((action) => action.tool === undefined),
      "A decision option never grants a tool",
    )
    const recommended = decisionCard.actions.filter(
      (action) => action.decision?.recommendation !== undefined,
    )

    assert.equal(recommended.length, 1, "Exactly one option is marked as recommended")
    assert.equal(recommended[0]?.decision?.recommendation, WHY_RECOMMENDED)
    const selected = recommended[0]

    assert.ok(selected)
    assert.equal(selected.label, OPTIONS[1].label)

    const choice = [{ cardId: decisionCard.id, actionId: selected.id }]
    const replies = await Promise.all([
      callSocket(hub, "act-decision", "actOnDeskCard", choice),
      callSocket(hub, "act-decision-again", "actOnDeskCard", choice),
    ])
    const act = replies.find((reply) => reply.success)
    const duplicate = replies.find((reply) => !reply.success)

    assert.ok(act, "One click must dispatch the choice")
    assert.match(duplicate?.error ?? "", /already handled/i)
    const acted = ActResult.parse(act.result)

    assert.equal(acted.botId, decisionCard.botId)
    assert.equal(acted.threadId, decisionCard.threadId, "The follow-up stays in the card's thread")
    assert.ok(acted.turnId, "The action must start a turn")

    const recorded = await fetchCard(hub, decisionCard.id)

    assert.equal(recorded.status, "acted")
    assert.equal(recorded.actedActionId, selected.id)
    assert.equal(recorded.actedTurnId, acted.turnId)

    const followUp = await waitForDone(chat, decisionCard.threadId, acted.turnId)
    const userMessages = followUp.events.filter(
      (record) => record.turnId === acted.turnId && record.event.type === "user_msg",
    )

    assert.equal(userMessages.length, 1)
    const followUpText =
      userMessages[0]?.event.type === "user_msg" ? userMessages[0].event.text : ""
    const option = OPTIONS.find(({ label }) => label === selected.label)

    assert.ok(option, "The selected option must be one of the posted options")
    assert.match(followUpText, /\[From your Desk\]/)
    assert.ok(followUpText.includes(selected.label), "The selected label is in the follow-up")
    assert.ok(followUpText.includes(option.impact), "The selected impact is the follow-up text")

    // An ordinary card keeps its own prompt and its acted records.
    const ordinaryRoutine = await saveRoutine("Ordinary note", "Post the note. [[ORDINARY_CARD]]")
    const ordinaryRun = await runRoutine(ordinaryRoutine.id, ordinaryRoutine.threadId)
    const ordinaryDesk = await callSocket(hub, "desk-after-ordinary", "desk")

    assert.equal(ordinaryDesk.success, true, ordinaryDesk.error ?? "desk failed")
    const ordinaryCard = z
      .array(DeskCard)
      .parse(ordinaryDesk.result)
      .find((card) => card.turnId === ordinaryRun.turnId && card.status === "open")

    assert.ok(ordinaryCard)
    assert.equal(ordinaryCard.actions.length, 1)
    assert.equal(ordinaryCard.actions[0]?.prompt, ORDINARY_ACTION_PROMPT)
    const ordinaryAction = ordinaryCard.actions[0]

    assert.ok(ordinaryAction)
    const ordinaryAct = await callSocket(hub, "act-ordinary", "actOnDeskCard", [
      { cardId: ordinaryCard.id, actionId: ordinaryAction.id },
    ])

    assert.equal(ordinaryAct.success, true, ordinaryAct.error ?? "ordinary actOnDeskCard failed")
    const ordinaryActed = ActResult.parse(ordinaryAct.result)

    assert.equal(ordinaryActed.threadId, ordinaryCard.threadId)
    assert.ok(ordinaryActed.turnId)
    const ordinaryRecorded = await fetchCard(hub, ordinaryCard.id)

    assert.equal(ordinaryRecorded.status, "acted")
    assert.equal(ordinaryRecorded.actedActionId, ordinaryAction.id)
    assert.equal(ordinaryRecorded.actedTurnId, ordinaryActed.turnId)
    await waitForDone(chat, ordinaryCard.threadId, ordinaryActed.turnId)

    const invalid = await saveRoutine(
      "Invalid decision",
      "Post the bad fixture. [[INVALID_DECISION]]",
    )
    const rejected = await runRoutine(invalid.id, invalid.threadId)
    const failedPost = rejected.events.find(({ event }) => event.type === "tool_end" && !event.ok)

    assert.ok(failedPost, JSON.stringify(rejected.events))
    const fallback = await callSocket(hub, "desk-after-failed-post", "desk")

    assert.equal(fallback.success, true)
    const note = DeskCard.array()
      .parse(fallback.result)
      .find((card) => card.threadId === invalid.threadId)

    assert.equal(note?.found, FALLBACK_REPLY)
    assert.deepEqual(note.actions, [])

    console.log(
      "PASS a background routine posts a durable decision card, one tap selects an option in the same thread, and ordinary Desk records are unchanged",
    )
  } finally {
    try {
      for (const socket of sockets) socket.close(1000, "Desk decisions finished")
    } finally {
      await mf.dispose()
    }

    assert.deepEqual(outbound, [], "The Worker attempted external network access")
    assert.deepEqual(backgroundErrors, [], "The Worker reported background errors")
  }
}
