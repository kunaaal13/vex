import { createFileRoute } from "@tanstack/react-router"

import { NewBotPage } from "@/pages/new-bot"

export const Route = createFileRoute("/_authed/")({ component: NewBotPage })
