import { createFileRoute } from "@tanstack/react-router"

import { NewBotPage } from "@/pages/new-bot"

/** Build a bot by hand: face, name and role. */
export const Route = createFileRoute("/_authed/bots/new")({ component: NewBotPage })
