import type { TypeSafeQuestion } from "./typesafe-question"

/** All question wording, options and criteria for a Jev call, kept in one auditable module. */
export type JevQuestions = Record<string, TypeSafeQuestion>

export const ORB_ANSWER_KEYS = ["family", "finish", "variant", "tint", "fits"] as const
export const GREETING_ANSWER_KEYS = ["focus", "sensitive"] as const

/** Questions that choose an orb from the bot's name and description. */
export function orbQuestions(): JevQuestions {
  return {
    family: {
      type: "choice",
      instructions: "Choose an abstract animated dot pattern that suits this bot's purpose.",
      criteria: {
        working: "Active, practical execution and operations",
        searching: "Research, exploration and discovery",
        solving: "Analysis, logic and solving problems",
        listening: "Listening, support and conversation",
        connecting: "Connections, coordination and networking",
        weaving: "Writing, synthesis and bringing ideas together",
        breathing: "Calm, reflection and wellbeing",
        shaping: "Design, making and creative work",
      },
    },
    finish: {
      type: "choice",
      instructions: "Choose a restrained finish that fits this bot's purpose.",
      criteria: {
        stock: "Neutral, minimal white dots",
        silver: "Polished, cool metallic dots",
        gold: "Warm, rich metallic dots",
      },
    },
    variant: {
      type: "choice",
      instructions: "Which visual variation suits the purpose described by `name` and `role`?",
      criteria: {
        balanced: "A standard look for a general-purpose bot",
        bold: "A striking look for a bot that should stand out",
        dense: "A detailed look for a bot that works with a lot of information",
        delicate: "A light, quiet look for a calm or supportive bot",
        geometry1: "A sparse, open pattern for a calm bot",
        geometry2: "A layered pattern for a bot that combines several tasks",
        geometry3: "A busy pattern for a bot with many concerns",
        geometry4: "A dense, fine pattern for a bot that handles detailed work",
        bloom: "An organic petal sculpture for creative expression and nurturing ideas",
        signal: "An ordered wave sculpture for interpreting data and detecting patterns",
      },
    },
    tint: {
      type: "choice",
      instructions: "Choose a tint that suits this bot's purpose.",
      criteria: {
        slate: "Neutral graphite grey",
        azure: "Clear cool blue",
        teal: "Blue-green",
        jade: "Deep green",
        amber: "Warm gold-orange",
        rose: "Soft pink-red",
        violet: "Purple",
        lime: "Bright yellow-green",
      },
    },
    fits: {
      type: "noul",
      instructions:
        "Does `name` or `role` describe a purpose that matches an active, research, analysis, listening, connection, writing, calm or design style?",
      criteria: {
        true: "The name or role names a purpose close to one of those styles",
        false: "The name and role give no clue about the bot's purpose",
      },
    },
  }
}

/** Questions that classify a submitted request for a later greeting. */
export function greetingQuestions(): JevQuestions {
  return {
    focus: {
      type: "choice",
      instructions: "What kind of work does the request primarily ask for?",
      criteria: {
        writing: "Writing or editing text",
        planning: "Planning, organizing or scheduling",
        research: "Finding or investigating information",
        other: "Another task, or no clear task",
      },
    },
    sensitive: {
      type: "noul",
      instructions: "Does `request` discuss a sensitive or distressing subject?",
      criteria: {
        true: "The request mentions personal loss, health, crisis or emotional distress",
        false: "A routine, matter-of-fact request with no personal or emotional content",
      },
    },
  }
}
