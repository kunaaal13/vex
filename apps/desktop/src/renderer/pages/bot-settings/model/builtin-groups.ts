import {
  BellRing,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  Download,
  FileDown,
  Gauge,
  Globe,
  KeyRound,
  ListChecks,
  ListTodo,
  type IconComponent,
  MessageCircleQuestion,
  LayoutGrid,
  MessageSquareText,
  PanelsTopLeft,
  Pin,
  Smile,
  UserRound,
} from "@/shared/ui/icons"

/** One rule row on the Tools page: every built-in tool with this rule key shares it. */
export interface BuiltinGroup {
  actionClass: string
  name: string
  detail: string
  icon: IconComponent
}

/**
 * Built-in tool groups, by the rule key their tools share. `builtin-groups.test.ts` checks this
 * against the tool catalogs, so a new action class cannot ship without a row the user can change.
 */
export const BUILTIN_GROUPS: readonly BuiltinGroup[] = [
  {
    actionClass: "browser",
    name: "Browser",
    detail: "Open, read and screenshot pages; click and type",
    icon: Globe,
  },
  {
    actionClass: "web",
    name: "Web fetch",
    detail: "Read public pages and APIs, and check links",
    icon: Download,
  },
  {
    actionClass: "secrets",
    name: "Secrets",
    detail: "Ask you for API keys and call those APIs with them; it never sees the keys",
    icon: KeyRound,
  },
  {
    actionClass: "questions",
    name: "Questions",
    detail: "Ask you a question with choices and wait for your answer",
    icon: MessageCircleQuestion,
  },
  {
    actionClass: "progress",
    name: "Progress updates",
    detail: "Post a short update during long work; you get a notification when you're away",
    icon: BellRing,
  },
  {
    actionClass: "engines",
    name: "Engine status",
    detail: "See which of your engines are signed in and how much plan room each has left",
    icon: Gauge,
  },
  {
    actionClass: "memory",
    name: "Memory",
    detail: "This bot's notes (MEMORY.md and files)",
    icon: Brain,
  },
  {
    actionClass: "reported",
    name: "Already reported",
    detail: "Remember findings it told you about, so routines do not repeat them",
    icon: ListChecks,
  },
  {
    actionClass: "user-memory",
    name: "Notes about you",
    detail: "Rewrite USER.md, which all your bots read",
    icon: UserRound,
  },
  {
    actionClass: "skills",
    name: "Skills",
    detail: "Read, suggest and save skills",
    icon: BookOpen,
  },
  {
    actionClass: "files",
    name: "Files",
    detail: "Share files you can download from the chat",
    icon: FileDown,
  },
  {
    actionClass: "views",
    name: "Views",
    detail: "Show charts, tables and small dashboards in the chat",
    icon: PanelsTopLeft,
  },
  {
    actionClass: "blocks",
    name: "Reply blocks",
    detail: "Show key numbers, lists, notes and buttons under a reply",
    icon: LayoutGrid,
  },
  {
    actionClass: "quick-replies",
    name: "Quick replies",
    detail: "Suggest short replies you can tap to send",
    icon: MessageSquareText,
  },
  {
    actionClass: "reactions",
    name: "Reactions",
    detail: "Put an emoji on your message, in place of a reply or with one",
    icon: Smile,
  },
  {
    actionClass: "pins",
    name: "Pins",
    detail: "Pin messages worth coming back to, in the chat header's list",
    icon: Pin,
  },
  {
    actionClass: "bots",
    name: "Other bots",
    detail: "Ask your other bots and use their answers",
    icon: Bot,
  },
  {
    actionClass: "routines",
    name: "Routine proposals",
    detail: "Set up routines it suggests",
    icon: CalendarClock,
  },
  {
    actionClass: "commitments",
    name: "Commitments",
    detail: "List what it owes you and start tracking new commitments",
    icon: ListChecks,
  },
  {
    actionClass: "commitment-progress",
    name: "Commitment progress",
    detail: "Record progress and evidence on its own commitments",
    icon: ListTodo,
  },
]
