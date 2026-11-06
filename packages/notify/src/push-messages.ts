/** One notification as the service worker shows it. `tag` replaces an older one with the same tag. */
export interface PushNotice {
  title: string
  body: string
  /** Opened when the notification is clicked. */
  url: string
  tag: string
}

/** A bot is waiting on an approval card. `reminder` is the nudge sent hours later. */
export function approvalNotice(
  bot: { id: number; name: string },
  action: string,
  cardId: string,
  reminder: boolean,
): PushNotice {
  return {
    title: reminder ? `${bot.name} is still waiting for you` : `${bot.name} needs your OK`,
    body: `Wants to use ${action}. Open to allow or deny.`,
    url: `/bots/${bot.id}`,
    tag: `card-${cardId}`,
  }
}

/** Sent from Settings to check the whole path. */
export const TEST_NOTICE: PushNotice = {
  title: "Kriyabot notifications are on",
  body: "You will hear from your bots when they need you.",
  url: "/settings/notifications",
  tag: "test",
}

/** A routine ran while nobody had its chat open: the start of its reply. */
export function routineNotice(
  bot: { id: number; name: string },
  routine: { name: string; threadId: number },
  reply: string,
): PushNotice {
  const text = reply.replaceAll(/\s+/g, " ").trim()

  return {
    title: `${bot.name} · ${routine.name}`,
    body: text.length > 160 ? `${text.slice(0, 159)}…` : text || "Finished.",
    url: `/bots/${bot.id}?thread=${routine.threadId}`,
    tag: `routine-${bot.id}-${routine.threadId}`,
  }
}
