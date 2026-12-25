import type { ComponentType } from "react";
import {
  Cloud,
  Database,
  MessageCircle,
  Wrench,
  ClipboardList,
  KeyRound,
  Mail,
  Hash,
  Gamepad2,
  FileEdit,
  GitBranch,
  FolderOpen,
  CreditCard,
  Phone,
  BarChart3,
  BookOpen,
  Calendar,
  Palette,
  Shield,
  Zap,
  Search,
  Plug,
  PenLine,
  Flame,
  Bell,
  type LucideProps,
} from "lucide-react";
import { getEmojiIcon } from "./emoji-icon-map";

/**
 * Map connector name patterns to Lucide icon components.
 * Matched against the lowercase connector name/ID.
 */
const CONNECTOR_LUCIDE_MAP: Record<string, ComponentType<LucideProps>> = {
  salesforce: Cloud,
  jira: ClipboardList,
  hubspot: MessageCircle,
  zendesk: MessageCircle,
  servicenow: Wrench,
  linear: PenLine,
  asana: ClipboardList,
  okta: KeyRound,
  resend: Mail,
  slack: Hash,
  discord: Gamepad2,
  notion: FileEdit,
  github: GitBranch,
  gitlab: GitBranch,
  "google-drive": FolderOpen,
  "google drive": FolderOpen,
  gmail: Mail,
  bigquery: Database,
  intercom: MessageCircle,
  docusign: PenLine,
  stripe: CreditCard,
  twilio: Phone,
  sendgrid: Mail,
  datadog: BarChart3,
  pagerduty: Bell,
  confluence: BookOpen,
  trello: ClipboardList,
  monday: Calendar,
  airtable: Database,
  figma: Palette,
  sentry: Shield,
  supabase: Zap,
  firebase: Flame,
  postgres: Database,
  mongodb: Database,
  redis: Database,
  elasticsearch: Search,
};

/** Resolve a Lucide icon component for a connector by name, falling back to emoji map then Plug. */
export function resolveConnectorLucideIcon(
  name: string,
  emoji: string,
): ComponentType<LucideProps> {
  const lower = name.toLowerCase();
  for (const [key, Icon] of Object.entries(CONNECTOR_LUCIDE_MAP)) {
    if (lower.includes(key)) return Icon;
  }
  return getEmojiIcon(emoji) || Plug;
}
