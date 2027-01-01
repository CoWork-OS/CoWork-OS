import type { LucideIcon } from "lucide-react";
import {
  Calendar,
  CircleCheck,
  Clock,
  Eye,
  FileText,
  Globe,
  Lightbulb,
  PencilLine,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { BotIcon } from "../BotGlyph";
import { isBrowserToolName, isSkillToolName } from "../../utils/timeline-tool-labels";

export type ActivityIconKind =
  | "agent"
  | "approval"
  | "calendar"
  | "command"
  | "generate"
  | "message"
  | "read"
  | "search"
  | "tool"
  | "verify"
  | "view"
  | "wait"
  | "web"
  | "work"
  | "write";

/**
 * Every activity row draws its icon at this weight, which matches the strokes of the text beside
 * it. The size is `--cw-transcript-icon-size` in main-content.css, next to the size of that text.
 */
export const ACTIVITY_ICON_STROKE = 1.75;

export const ACTIVITY_ICONS: Record<ActivityIconKind, { icon: LucideIcon; label: string }> = {
  agent: { icon: BotIcon, label: "Sub-agent activity" },
  approval: { icon: CircleCheck, label: "Approved activity" },
  calendar: { icon: Calendar, label: "Calendar activity" },
  command: { icon: SquareTerminal, label: "Command activity" },
  generate: { icon: Sparkles, label: "Generation activity" },
  message: { icon: Send, label: "Message activity" },
  read: { icon: FileText, label: "Reading activity" },
  search: { icon: Search, label: "Search activity" },
  tool: { icon: Wrench, label: "Tool activity" },
  verify: { icon: ShieldCheck, label: "Verification activity" },
  view: { icon: Eye, label: "Review activity" },
  wait: { icon: Clock, label: "Waiting" },
  web: { icon: Globe, label: "Web activity" },
  work: { icon: Lightbulb, label: "Agent activity" },
  write: { icon: PencilLine, label: "File change activity" },
};

const TOOL_KINDS: Record<string, ActivityIconKind> = {
  context_recall: "search",
  count_text: "read",
  edit_file: "write",
  execute_code: "command",
  get_file_info: "read",
  glob: "search",
  grep: "search",
  http_request: "web",
  list_directory: "read",
  read_file: "read",
  read_files: "read",
  run_command: "command",
  search_files: "search",
  spawn_agent: "agent",
  start_session: "agent",
  tool_result_read: "read",
  web_fetch: "web",
  web_search: "web",
  write_file: "write",
};

export function activityIconKindForTool(tool: string): ActivityIconKind {
  if (Object.hasOwn(TOOL_KINDS, tool)) return TOOL_KINDS[tool];
  if (isSkillToolName(tool)) return "read";
  if (isBrowserToolName(tool)) return "web";
  if (/(?:^|_)send_(?:draft|email|mail|message|dm)$/.test(tool)) return "message";
  if (/(?:^|_)(?:create|schedule)_event$/.test(tool)) return "calendar";
  return "tool";
}

// A plan step has no tool to go by, only its wording, which starts with what it does.
const LABEL_KINDS: [RegExp, ActivityIconKind][] = [
  [/^wait/i, "wait"],
  [/^start(?:ing|ed) (?:a )?subagents?\b/i, "agent"],
  [/^approv/i, "approval"],
  [/^(?:look|review|inspect|examin|view|compar|analy[sz])/i, "view"],
  [/^(?:search|find|found|explor|discover|research|matched)/i, "search"],
  [/^(?:read(?!y)|list(?:ing|ed)\b)/i, "read"],
  [/^(?:verif|check|test|confirm|validat)/i, "verify"],
  [/^(?:run|ran|stopped|execut|install|build|built)(?:n?ing|ed|s)?\b/i, "command"],
  [/^(?:brows|open|visit|fetch|navigat)/i, "web"],
  [/^(?:writ|wrote|edit|creat|updat|add(?:ing|ed)?\b|draft|sav|chang|fix|prepar)/i, "write"],
  [/^(?:generat|design)/i, "generate"],
  [/^(?:sen[dt]|repl|messag|email)/i, "message"],
  [/^(?:us(?:ing|ed)|call(?:ing|ed))\b/i, "tool"],
];

/** The icon for a row that only has words: its leading verb decides. */
export function activityIconKindForLabel(label: string): ActivityIconKind {
  const text = label.trim();
  return LABEL_KINDS.find(([pattern]) => pattern.test(text))?.[1] ?? "work";
}
