import { useEffect, useRef, useState } from "react";
import {
  Box,
  BookOpen,
  Briefcase,
  Bug,
  Calendar,
  Car,
  ChartPie,
  CircleCheckBig,
  Clapperboard,
  Clock,
  CloudSun,
  CookingPot,
  Database,
  Dumbbell,
  FileText,
  FlaskConical,
  Folder,
  Gamepad2,
  Gift,
  Globe,
  GraduationCap,
  HeartPulse,
  Image,
  Languages,
  Leaf,
  Lightbulb,
  Mail,
  Map as MapIcon,
  Megaphone,
  MessageCircle,
  Mic,
  Music,
  Newspaper,
  Palette,
  PawPrint,
  Pencil,
  Plane,
  Presentation,
  Puzzle,
  Receipt,
  Rocket,
  Scale,
  Server,
  Shield,
  ShoppingBag,
  Smartphone,
  Sofa,
  SquareTerminal,
  Star,
  Table,
  Target,
  Telescope,
  Wallet,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { BotIcon } from "../BotGlyph";
import {
  SIDEBAR_ICONS_MAX_ITEMS,
  isSidebarIconId,
  type SidebarIconId,
} from "../../../shared/sidebar-icons";
import type { Task } from "../../../shared/types";
import { getSessionMode } from "../Sidebar";

export const SIDEBAR_STRIP_ICONS: Record<SidebarIconId, LucideIcon> = {
  chat: MessageCircle,
  folder: Folder,
  code: SquareTerminal,
  bug: Bug,
  app: Smartphone,
  web: Globe,
  server: Server,
  data: Database,
  chart: ChartPie,
  table: Table,
  video: Clapperboard,
  image: Image,
  music: Music,
  voice: Mic,
  design: Palette,
  presentation: Presentation,
  document: FileText,
  book: BookOpen,
  writing: Pencil,
  news: Newspaper,
  mail: Mail,
  announcement: Megaphone,
  calendar: Calendar,
  clock: Clock,
  checklist: CircleCheckBig,
  goal: Target,
  idea: Lightbulb,
  research: Telescope,
  science: FlaskConical,
  school: GraduationCap,
  money: Wallet,
  receipt: Receipt,
  shopping: ShoppingBag,
  business: Briefcase,
  law: Scale,
  security: Shield,
  tools: Wrench,
  robot: BotIcon,
  launch: Rocket,
  package: Box,
  travel: Plane,
  place: MapIcon,
  home: Sofa,
  food: CookingPot,
  health: HeartPulse,
  fitness: Dumbbell,
  nature: Leaf,
  animal: PawPrint,
  weather: CloudSun,
  car: Car,
  game: Gamepad2,
  gift: Gift,
  puzzle: Puzzle,
  language: Languages,
  star: Star,
};

/** Until the model has picked one, or without a model: what the session's type says. */
export function getStandInIcon(task: Task): SidebarIconId {
  switch (getSessionMode(task)) {
    case "video":
      return "video";
    case "scheduled":
      return "clock";
    case "think":
      return "idea";
    case "autonomous":
      return "robot";
    default:
      return "chat";
  }
}

export interface StripIconItem {
  id: string;
  kind: "project" | "session";
  title: string;
}

interface StoredIcon {
  icon: SidebarIconId;
  /** The title it was picked for; a renamed session or project gets a new pick. */
  title: string;
}

export const SIDEBAR_STRIP_ICONS_KEY = "cowork.sidebar.strip-icons.v1";
const MAX_STORED_ICONS = 400;
/** A new session's title changes once or twice in its first seconds; ask after it settles. */
const ASK_DELAY_MS = 2_500;

export function readStripIcons(
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage,
): Map<string, StoredIcon> {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(SIDEBAR_STRIP_ICONS_KEY) || "[]");
    if (!Array.isArray(parsed)) return new Map();
    return new Map(
      parsed.filter(
        (entry): entry is [string, StoredIcon] =>
          Array.isArray(entry) &&
          typeof entry[0] === "string" &&
          isSidebarIconId(entry[1]?.icon) &&
          typeof entry[1]?.title === "string",
      ),
    );
  } catch {
    return new Map();
  }
}

export function writeStripIcons(
  icons: ReadonlyMap<string, StoredIcon>,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
): void {
  try {
    // The newest picks are last.
    storage?.setItem(SIDEBAR_STRIP_ICONS_KEY, JSON.stringify([...icons].slice(-MAX_STORED_ICONS)));
  } catch {
    // The picks still hold until the app closes.
  }
}

interface AskedTitle {
  title: string;
  attempts: number;
  /** When the title may be asked about again, if it still has no icon then. */
  retryAt: number;
}

const RETRY_DELAY_MS = 5 * 60_000;
const MAX_ATTEMPTS = 3;

/**
 * An answer can fail to come, for example while a local model that takes one request at a time
 * is busy with a long task. Asking again waits a while, and stops after a few attempts.
 */
export function nextAsk(previous: AskedTitle | undefined, title: string, now: number): AskedTitle {
  const attempts = previous?.title === title ? previous.attempts + 1 : 1;
  return {
    title,
    attempts,
    retryAt: attempts < MAX_ATTEMPTS ? now + RETRY_DELAY_MS : Number.POSITIVE_INFINITY,
  };
}

/** Items to ask about: no pick for their present title, and not asked about it recently. */
export function getItemsWithoutIcon(
  items: readonly StripIconItem[],
  icons: ReadonlyMap<string, StoredIcon>,
  asked: ReadonlyMap<string, AskedTitle>,
  now: number,
): StripIconItem[] {
  return items
    .filter((item) => {
      if (icons.get(item.id)?.title === item.title) return false;
      const last = asked.get(item.id);
      return last?.title !== item.title || now >= last.retryAt;
    })
    .slice(0, SIDEBAR_ICONS_MAX_ITEMS);
}

/** What was asked since the app started, by item id. */
const askedTitles = new Map<string, AskedTitle>();

/** The icon picked for each item. Asks once per title and keeps the answer. */
export function useStripIcons(items: readonly StripIconItem[]): ReadonlyMap<string, StoredIcon> {
  const [icons, setIcons] = useState(() => readStripIcons());
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const pendingKey = getItemsWithoutIcon(items, icons, askedTitles, Date.now())
    .map((item) => `${item.id}\n${item.title}`)
    .join("\n");

  useEffect(() => {
    if (!pendingKey) return;
    const timer = setTimeout(() => {
      const pick = window.electronAPI?.pickSidebarIcons;
      const now = Date.now();
      const pending = getItemsWithoutIcon(itemsRef.current, readStripIcons(), askedTitles, now);
      if (!pick || pending.length === 0) return;
      for (const item of pending) {
        askedTitles.set(item.id, nextAsk(askedTitles.get(item.id), item.title, now));
      }
      const idsOf = (kind: StripIconItem["kind"]) =>
        pending.filter((item) => item.kind === kind).map((item) => item.id);
      void pick({ taskIds: idsOf("session"), workspaceIds: idsOf("project") })
        .then((picks) => {
          const next = readStripIcons();
          for (const item of pending) {
            const icon = picks[item.id];
            if (!isSidebarIconId(icon)) continue;
            next.delete(item.id);
            next.set(item.id, { icon, title: item.title });
          }
          writeStripIcons(next);
          setIcons(next);
        })
        .catch((error: unknown) => console.error("Failed to pick sidebar icons:", error));
    }, ASK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pendingKey]);

  return icons;
}
