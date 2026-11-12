import { createFileRoute } from "@tanstack/react-router"

import { BotSkillsPage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/skills")({
  component: function BotSkillsPageRoute() {
    const { botId } = Route.useParams()

    return <BotSkillsPage botId={botId} />
  },
})
