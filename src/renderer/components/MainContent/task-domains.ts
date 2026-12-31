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
  auto: "Adapts orchestration automatically",
  code: "Optimized for coding and refactors",
  research: "Optimized for research and synthesis",
  operations: "Optimized for infra and operational workflows",
  writing: "Optimized for writing and editing output",
  general: "Balanced behavior for mixed tasks",
  media: "Video generation mode — uses video tools strongly",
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
