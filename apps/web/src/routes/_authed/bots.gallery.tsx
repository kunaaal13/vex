import { createFileRoute } from "@tanstack/react-router"

import { BotGalleryPage } from "@/pages/bot-gallery"

/** The bot gallery: built-in and published templates to add as new bots. */
export const Route = createFileRoute("/_authed/bots/gallery")({ component: BotGalleryPage })
