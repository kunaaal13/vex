// App icons: Hugeicons stroke-rounded glyphs under the names call sites use. GLYPHS maps each
// name to its glyph; swap a glyph there and every call site follows.

import {
  AlarmClockIcon,
  Alert02Icon,
  AlertCircleIcon,
  ArchiveIcon,
  ArrowDown01Icon,
  ArrowDown02Icon,
  ArrowExpandDiagonal01Icon,
  ArrowLeft01Icon,
  ArrowLeft02Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowTurnBackwardIcon,
  ArrowUp01Icon,
  ArrowUp02Icon,
  ArrowUpRight01Icon,
  Attachment01Icon,
  BellRingIcon,
  Bookmark01Icon,
  BookOpen01Icon,
  BotIcon,
  BrainIcon,
  BulbIcon,
  CalendarClockIcon,
  Cancel01Icon,
  Chat01Icon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  CircleArrowDown02Icon,
  CircleDotIcon,
  CircleIcon,
  ClipboardListIcon,
  Clock01Icon,
  CloudIcon,
  CloudUploadIcon,
  CollapseIcon,
  ComputerIcon,
  Copy01Icon,
  CornerDownLeftIcon,
  CornerDownRightIcon,
  CpuIcon,
  CursorPointer02Icon,
  DashboardSpeed01Icon,
  Delete02Icon,
  Download01Icon,
  File02Icon,
  FileDownloadIcon,
  FileEditIcon,
  FileImageIcon,
  FileMusicIcon,
  FileSpreadsheetIcon,
  FileVideoIcon,
  FilterHorizontalIcon,
  FlowchartIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderImportIcon,
  FolderTreeIcon,
  GitBranchIcon,
  GitCommitIcon,
  GitCompareIcon,
  GitPullRequestIcon,
  Globe02Icon,
  GridViewIcon,
  HistoryIcon,
  Home01Icon,
  InboxIcon,
  InformationCircleIcon,
  Key01Icon,
  KeyboardIcon,
  LaptopIcon,
  Layout01Icon,
  LayoutTemplateIcon,
  LayoutTwoColumnIcon,
  LinkSquare02Icon,
  ListTodoIcon,
  ListViewIcon,
  Loading02Icon,
  Loading03Icon,
  Login01Icon,
  Logout01Icon,
  Mail01Icon,
  Message01Icon,
  MessageAdd01Icon,
  MessageMultiple01Icon,
  MessageQuestionIcon,
  Mic01Icon,
  MinusSignIcon,
  Moon02Icon,
  MoreHorizontalIcon,
  Mortarboard02Icon,
  NextIcon,
  Notification01Icon,
  NotificationOff01Icon,
  OctagonAlertIcon,
  PackageIcon,
  PaintBoardIcon,
  PauseIcon,
  PencilEdit01Icon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  Plug01Icon,
  PlugSocketIcon,
  PlusSignIcon,
  QuoteUpIcon,
  RefreshIcon,
  ReloadIcon,
  ScrollIcon,
  Search01Icon,
  SecurityCheckIcon,
  SecurityWarningIcon,
  Settings02Icon,
  ShieldQuestionMarkIcon,
  SidebarLeftIcon,
  SmileIcon,
  SourceCodeIcon,
  SparklesIcon,
  Sun03Icon,
  TerminalIcon,
  TextAlignJustifyCenterIcon,
  TextWrapIcon,
  Tick02Icon,
  Undo02Icon,
  UndoIcon,
  UnfoldMoreIcon,
  UserAdd01Icon,
  UserGroupIcon,
  UserIcon,
  UserMultipleIcon,
  UserRemove01Icon,
  ViewIcon,
  ViewOffSlashIcon,
  WebhookIcon,
  Wrench01Icon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type HugeiconsIconProps, type IconSvgElement } from "@hugeicons/react"
import { isUndefined } from "@vex/core/shared/guards"
import type * as React from "react"

/** Props an app icon takes: SVG attributes plus Hugeicons' `size` and `strokeWidth`. */
export type IconProps = Omit<HugeiconsIconProps, "icon" | "altIcon" | "showAlt">

/** An app icon component, for nav items and lookup tables that hold one. */
export type IconComponent = (props: IconProps) => React.ReactElement

const GLYPHS = {
  Code: SourceCodeIcon,
  Flowchart: FlowchartIcon,
  FolderTree: FolderTreeIcon,
  ListView: ListViewIcon,
  SideChat: MessageMultiple01Icon,
  BringBack: ArrowTurnBackwardIcon,
  Folder: Folder01Icon,
  GitCommit: GitCommitIcon,
  GitPullRequest: GitPullRequestIcon,
  CloudUpload: CloudUploadIcon,
  Cloud: CloudIcon,
  ChevronLeft: ArrowLeft01Icon,
  ChevronsDownUp: CollapseIcon,
  Columns2: LayoutTwoColumnIcon,
  AlignJustify: TextAlignJustifyCenterIcon,
  GitCompare: GitCompareIcon,
  AlarmClock: AlarmClockIcon,
  Archive: ArchiveIcon,
  Bookmark: Bookmark01Icon,
  ArrowDown: ArrowDown02Icon,
  ArrowDownCircle: CircleArrowDown02Icon,
  ArrowLeft: ArrowLeft02Icon,
  ArrowRight: ArrowRight02Icon,
  ArrowUp: ArrowUp02Icon,
  ArrowUpRight: ArrowUpRight01Icon,
  Bell: Notification01Icon,
  BellOff: NotificationOff01Icon,
  BellRing: BellRingIcon,
  BookOpen: BookOpen01Icon,
  Bot: BotIcon,
  Box: PackageIcon,
  Brain: BrainIcon,
  CalendarClock: CalendarClockIcon,
  Check: Tick02Icon,
  ChevronDown: ArrowDown01Icon,
  ChevronRight: ArrowRight01Icon,
  ChevronUp: ArrowUp01Icon,
  ChevronsUpDown: UnfoldMoreIcon,
  Circle: CircleIcon,
  CircleAlert: AlertCircleIcon,
  CircleCheck: CheckmarkCircle02Icon,
  CircleDot: CircleDotIcon,
  ClipboardList: ClipboardListIcon,
  Clock: Clock01Icon,
  Copy: Copy01Icon,
  CornerDownLeft: CornerDownLeftIcon,
  CornerDownRight: CornerDownRightIcon,
  Cpu: CpuIcon,
  Download: Download01Icon,
  ExternalLink: LinkSquare02Icon,
  Eye: ViewIcon,
  EyeOff: ViewOffSlashIcon,
  FileAudio: FileMusicIcon,
  FileDown: FileDownloadIcon,
  FileEdit: FileEditIcon,
  FileImage: FileImageIcon,
  FileSpreadsheet: FileSpreadsheetIcon,
  FileText: File02Icon,
  FileVideo: FileVideoIcon,
  FolderInput: FolderImportIcon,
  FolderPlus: FolderAddIcon,
  Gauge: DashboardSpeed01Icon,
  GitBranch: GitBranchIcon,
  Globe: Globe02Icon,
  GraduationCap: Mortarboard02Icon,
  History: HistoryIcon,
  House: Home01Icon,
  Inbox: InboxIcon,
  Info: InformationCircleIcon,
  KeyRound: Key01Icon,
  Keyboard: KeyboardIcon,
  Laptop: LaptopIcon,
  LayoutGrid: GridViewIcon,
  LayoutTemplate: LayoutTemplateIcon,
  Lightbulb: BulbIcon,
  ListChecks: CheckListIcon,
  ListTodo: ListTodoIcon,
  Loader: Loading03Icon,
  Loader2: Loading02Icon,
  LogIn: Login01Icon,
  LogOut: Logout01Icon,
  Mail: Mail01Icon,
  Maximize2: ArrowExpandDiagonal01Icon,
  MessageCircleQuestion: MessageQuestionIcon,
  MessageSquare: Message01Icon,
  MessageSquarePlus: MessageAdd01Icon,
  MessageSquareText: Chat01Icon,
  Mic: Mic01Icon,
  Monitor: ComputerIcon,
  Moon: Moon02Icon,
  MoreHorizontal: MoreHorizontalIcon,
  MousePointerClick: CursorPointer02Icon,
  OctagonAlert: OctagonAlertIcon,
  Palette: PaintBoardIcon,
  PanelLeft: SidebarLeftIcon,
  PanelsTopLeft: Layout01Icon,
  Paperclip: Attachment01Icon,
  Pause: PauseIcon,
  Pencil: PencilEdit01Icon,
  PencilLine: PencilEdit01Icon,
  Pin: PinIcon,
  PinOff: PinOffIcon,
  Play: PlayIcon,
  Plug: Plug01Icon,
  Minus: MinusSignIcon,
  Plus: PlusSignIcon,
  Quote: QuoteUpIcon,
  RefreshCw: ReloadIcon,
  RotateCcw: UndoIcon,
  RotateCw: RefreshIcon,
  ScrollText: ScrollIcon,
  Search: Search01Icon,
  Settings: Settings02Icon,
  Settings2: FilterHorizontalIcon,
  ShieldAlert: SecurityWarningIcon,
  ShieldCheck: SecurityCheckIcon,
  ShieldQuestion: ShieldQuestionMarkIcon,
  Smile: SmileIcon,
  Sparkles: SparklesIcon,
  SquarePen: PencilEdit02Icon,
  StepForward: NextIcon,
  Sun: Sun03Icon,
  Terminal: TerminalIcon,
  Trash2: Delete02Icon,
  TriangleAlert: Alert02Icon,
  Undo2: Undo02Icon,
  Unplug: PlugSocketIcon,
  UserMinus: UserRemove01Icon,
  UserPlus: UserAdd01Icon,
  UserRound: UserIcon,
  Users: UserMultipleIcon,
  UsersRound: UserGroupIcon,
  Webhook: WebhookIcon,
  WrapText: TextWrapIcon,
  Wrench: Wrench01Icon,
  X: Cancel01Icon,
  ZoomIn: ZoomInIcon,
  ZoomOut: ZoomOutIcon,
} satisfies Record<string, IconSvgElement>

/** The name of an app icon, as `iconSvg` takes it. */
export type IconName = keyof typeof GLYPHS

/** Stroke width for every icon; Hugeicons draws at 1.5, which reads thin at 16px. */
const STROKE_WIDTH = 1.75

function icon(name: IconName): IconComponent {
  const glyph = GLYPHS[name]

  // Decorative unless labelled, as call sites mark them beside visible text.
  function Icon({ strokeWidth = STROKE_WIDTH, "aria-hidden": ariaHidden, ...props }: IconProps) {
    const hidden = ariaHidden ?? isUndefined(props["aria-label"])

    return <HugeiconsIcon icon={glyph} strokeWidth={strokeWidth} aria-hidden={hidden} {...props} />
  }

  Icon.displayName = name

  return Icon
}

/** A glyph attribute name as SVG markup writes it: `strokeWidth` becomes `stroke-width`. */
const svgAttribute = (name: string) =>
  name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

const escapeAttribute = (value: string | number) =>
  String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")

/**
 * An icon as SVG markup, for HTML that React does not render (markdown hooks). Decorative: it is
 * `aria-hidden`, so the element around it carries the label.
 */
export function iconSvg(name: IconName, className = ""): string {
  const parts = GLYPHS[name].map(([tag, attributes]) => {
    const attrs = Object.entries(attributes).flatMap(([key, value]) => {
      if (key === "key") return []

      const stroke = key === "strokeWidth" ? STROKE_WIDTH : value

      return [`${svgAttribute(key)}="${escapeAttribute(stroke)}"`]
    })

    return `<${tag} ${attrs.join(" ")}/>`
  })

  const classes = className ? ` class="${escapeAttribute(className)}"` : ""

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true"${classes}>${parts.join("")}</svg>`
}

// One component per GLYPHS name, each named like the icon call sites asked for.
export const FolderTree = icon("FolderTree")
export const ListView = icon("ListView")
export const SideChat = icon("SideChat")
export const BringBack = icon("BringBack")
export const Folder = icon("Folder")
export const GitCommit = icon("GitCommit")
export const GitPullRequest = icon("GitPullRequest")
export const CloudUpload = icon("CloudUpload")
export const Cloud = icon("Cloud")
export const ChevronLeft = icon("ChevronLeft")
export const ChevronsDownUp = icon("ChevronsDownUp")
export const Columns2 = icon("Columns2")
export const AlignJustify = icon("AlignJustify")
export const GitCompare = icon("GitCompare")
export const AlarmClock = icon("AlarmClock")
export const Archive = icon("Archive")
export const Bookmark = icon("Bookmark")
export const ArrowDown = icon("ArrowDown")
export const ArrowDownCircle = icon("ArrowDownCircle")
export const ArrowLeft = icon("ArrowLeft")
export const ArrowRight = icon("ArrowRight")
export const ArrowUp = icon("ArrowUp")
export const ArrowUpRight = icon("ArrowUpRight")
export const Bell = icon("Bell")
export const BellOff = icon("BellOff")
export const BellRing = icon("BellRing")
export const BookOpen = icon("BookOpen")
export const Bot = icon("Bot")
export const Box = icon("Box")
export const Brain = icon("Brain")
export const CalendarClock = icon("CalendarClock")
export const Check = icon("Check")
export const ChevronDown = icon("ChevronDown")
export const ChevronRight = icon("ChevronRight")
export const ChevronUp = icon("ChevronUp")
export const ChevronsUpDown = icon("ChevronsUpDown")
export const Circle = icon("Circle")
export const CircleAlert = icon("CircleAlert")
export const CircleCheck = icon("CircleCheck")
export const CircleDot = icon("CircleDot")
export const ClipboardList = icon("ClipboardList")
export const Clock = icon("Clock")
export const Code = icon("Code")
export const Copy = icon("Copy")
export const CornerDownLeft = icon("CornerDownLeft")
export const CornerDownRight = icon("CornerDownRight")
export const Cpu = icon("Cpu")
export const Download = icon("Download")
export const ExternalLink = icon("ExternalLink")
export const Eye = icon("Eye")
export const Flowchart = icon("Flowchart")
export const EyeOff = icon("EyeOff")
export const FileAudio = icon("FileAudio")
export const FileDown = icon("FileDown")
export const FileEdit = icon("FileEdit")
export const FileImage = icon("FileImage")
export const FileSpreadsheet = icon("FileSpreadsheet")
export const FileText = icon("FileText")
export const FileVideo = icon("FileVideo")
export const FolderInput = icon("FolderInput")
export const FolderPlus = icon("FolderPlus")
export const Gauge = icon("Gauge")
export const GitBranch = icon("GitBranch")
export const Globe = icon("Globe")
export const GraduationCap = icon("GraduationCap")
export const History = icon("History")
export const House = icon("House")
export const Inbox = icon("Inbox")
export const Info = icon("Info")
export const KeyRound = icon("KeyRound")
export const Keyboard = icon("Keyboard")
export const Laptop = icon("Laptop")
export const LayoutGrid = icon("LayoutGrid")
export const LayoutTemplate = icon("LayoutTemplate")
export const Lightbulb = icon("Lightbulb")
export const ListChecks = icon("ListChecks")
export const ListTodo = icon("ListTodo")
export const Loader = icon("Loader")
export const Loader2 = icon("Loader2")
export const LogIn = icon("LogIn")
export const LogOut = icon("LogOut")
export const Mail = icon("Mail")
export const Maximize2 = icon("Maximize2")
export const MessageCircleQuestion = icon("MessageCircleQuestion")
export const MessageSquare = icon("MessageSquare")
export const MessageSquarePlus = icon("MessageSquarePlus")
export const MessageSquareText = icon("MessageSquareText")
export const Mic = icon("Mic")
export const Monitor = icon("Monitor")
export const Moon = icon("Moon")
export const MoreHorizontal = icon("MoreHorizontal")
export const MousePointerClick = icon("MousePointerClick")
export const OctagonAlert = icon("OctagonAlert")
export const Palette = icon("Palette")
export const PanelLeft = icon("PanelLeft")
export const PanelsTopLeft = icon("PanelsTopLeft")
export const Paperclip = icon("Paperclip")
export const Pause = icon("Pause")
export const Pencil = icon("Pencil")
export const PencilLine = icon("PencilLine")
export const Pin = icon("Pin")
export const PinOff = icon("PinOff")
export const Play = icon("Play")
export const Plug = icon("Plug")
export const Minus = icon("Minus")
export const Plus = icon("Plus")
export const Quote = icon("Quote")
export const RefreshCw = icon("RefreshCw")
export const RotateCcw = icon("RotateCcw")
export const RotateCw = icon("RotateCw")
export const ScrollText = icon("ScrollText")
export const Search = icon("Search")
export const Settings = icon("Settings")
export const Settings2 = icon("Settings2")
export const ShieldAlert = icon("ShieldAlert")
export const ShieldCheck = icon("ShieldCheck")
export const ShieldQuestion = icon("ShieldQuestion")
export const Smile = icon("Smile")
export const Sparkles = icon("Sparkles")
export const SquarePen = icon("SquarePen")
export const StepForward = icon("StepForward")
export const Sun = icon("Sun")
export const Terminal = icon("Terminal")
export const Trash2 = icon("Trash2")
export const TriangleAlert = icon("TriangleAlert")
export const Undo2 = icon("Undo2")
export const Unplug = icon("Unplug")
export const UserMinus = icon("UserMinus")
export const UserPlus = icon("UserPlus")
export const UserRound = icon("UserRound")
export const Users = icon("Users")
export const UsersRound = icon("UsersRound")
export const Webhook = icon("Webhook")
export const WrapText = icon("WrapText")
export const Wrench = icon("Wrench")
export const X = icon("X")
export const ZoomIn = icon("ZoomIn")
export const ZoomOut = icon("ZoomOut")

/** shadcn-style aliases for the icons above. */
export {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  ChevronUp as ChevronUpIcon,
  Copy as CopyIcon,
  Globe as GlobeIcon,
  Info as InfoIcon,
  Lightbulb as LightbulbIcon,
  Loader as LoaderIcon,
  Loader2 as Loader2Icon,
  OctagonAlert as OctagonAlertIcon,
  PanelLeft as PanelLeftIcon,
  Search as SearchIcon,
  TriangleAlert as TriangleAlertIcon,
  WrapText as WrapTextIcon,
  X as XIcon,
}
