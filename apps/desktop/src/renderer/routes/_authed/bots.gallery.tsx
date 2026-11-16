import { createFileRoute } from "@tanstack/react-router"

import { BotGalleryPage } from "@/pages/bot-gallery"
import { GallerySearch } from "@/pages/bot-gallery/search"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

/** The bot gallery: built-in and published templates to add as new bots. */
export const Route = createFileRoute("/_authed/bots/gallery")({
  validateSearch: GallerySearch,
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(hubQueries.templates(context.user.id)).catch(keepReadError),
  component: BotGalleryPage,
})
