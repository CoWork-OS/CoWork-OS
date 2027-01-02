import type { TaskDomain } from "../../../shared/types";
import { Sparkles, Code, BookOpen, Settings, PenLine, LayoutGrid, Film } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export const TASK_DOMAIN_ORDER: TaskDomain[] = [
  "auto",
  "code",
  "research",
  "operations",
  "writing",
  "general",
  "media",
];
export const TASK_DOMAIN_LABEL: Record<TaskDomain, string> = {
  auto: "Auto",
  code: "Code",
  research: "Research",
  operations: "Operations",
  writing: "Writing",
  general: "General",
  media: "Video",
};
export const TASK_DOMAIN_HINT: Record<TaskDomain, string> = {
  auto: "Chooses the way of working that fits the task",
  code: "For writing and changing code",
  research: "For finding information and summing it up",
  operations: "For servers, deployments and routine operations",
  writing: "For writing and editing text",
  general: "For tasks that mix several kinds of work",
  media: "For making videos with the video tools",
};
export const TASK_DOMAIN_ICON: Record<TaskDomain, LucideIcon> = {
  auto: Sparkles,
  code: Code,
  research: BookOpen,
  operations: Settings,
  writing: PenLine,
  general: LayoutGrid,
  media: Film,
};
