import { OrbFamily, OrbFinish, OrbVariant } from "@vex/protocol/bot-avatars"
import { z } from "zod"

const Choice = z.object({
  answers: z.object({
    family: z.object({ type: z.literal("choice"), choice: OrbFamily }),
    finish: z.object({ type: z.literal("choice"), choice: OrbFinish }),
    variant: z.object({ type: z.literal("choice"), choice: OrbVariant }),
  }),
})

/** Ask Jev which orb family and finish fit the bot's role. */
export async function chooseOrb(
  apiKey: string,
  name: string,
  role: string,
): Promise<{ family: OrbFamily; finish: OrbFinish; variant: OrbVariant }> {
  const response = await fetch("https://api.typesafe.ai/v1/systemone", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      model: "jev-latest",
      state: { name, role },
      questions: {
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
          instructions:
            "Choose a visual variation that best fits this bot. Geometry options describe each family's appearance separately.",
          criteria: {
            balanced: "Balanced, standard density and particle size",
            bold: "Fewer, larger particles with a bold presence",
            dense: "Many small particles with a detailed appearance",
            delicate: "Slightly fewer particles with stronger dots",
            geometry1:
              "Working: three orbits; searching/solving/listening: wide longitude rings; connecting: eight nodes; weaving: one turn; breathing: broad bands; shaping: circle",
            geometry2:
              "Working: five orbits; searching/solving/listening: more latitude rings; connecting: twelve nodes; weaving: two turns; breathing: moderate bands; shaping: triangle",
            geometry3:
              "Working: seven orbits; searching/solving/listening: sparse rings; connecting: nine connected nodes; weaving: four turns; breathing: narrow bands; shaping: square",
            geometry4:
              "Working: nine orbits; searching/solving/listening: dense rings; connecting: sixteen nodes; weaving: five turns; breathing: fine bands; shaping: compact morph",
          },
        },
      },
    }),
  })

  if (!response.ok) {
    console.warn(`TypeSafe orb request returned HTTP ${response.status}`)

    throw new Error("TypeSafe request failed")
  }

  const result = Choice.parse(await response.json())

  return {
    family: result.answers.family.choice,
    finish: result.answers.finish.choice,
    variant: result.answers.variant.choice,
  }
}
