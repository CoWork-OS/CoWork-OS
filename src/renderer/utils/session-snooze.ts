import type { SidebarSessionActivityResolver } from "./sidebar-session-state";

export interface SnoozeChoice {
  id: "hour" | "evening" | "tomorrow" | "monday";
  label: string;
  until: number;
}

const at = (now: Date, days: number, hour: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();

/** The times on offer, soonest first. One that is almost here, or the same as another, is left out. */
export function snoozeChoices(now: Date): SnoozeChoice[] {
  const choices: SnoozeChoice[] = [
    { id: "hour", label: "In 1 hour", until: now.getTime() + 60 * 60_000 },
  ];
  if (now.getHours() < 17)
    choices.push({ id: "evening", label: "This evening", until: at(now, 0, 18) });
  choices.push({ id: "tomorrow", label: "Tomorrow", until: at(now, 1, 9) });
  const untilMonday = (8 - now.getDay()) % 7 || 7;
  if (untilMonday > 1)
    choices.push({ id: "monday", label: "Next week", until: at(now, untilMonday, 9) });
  return choices;
}

/** "18:00" today, "Tue 09:00" within a week, "12 Jan 09:00" later. */
export function snoozeTime(until: number, now: Date): string {
  const date = new Date(until);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return time;
  const day =
    until < at(now, 7, 0)
      ? date.toLocaleDateString(undefined, { weekday: "short" })
      : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${day} ${time}`;
}

export interface SnoozedSessions {
  /** Put aside, with the time each comes back. */
  asleep: ReadonlyMap<string, number>;
  /** Their time has come and they were not opened since. */
  back: ReadonlySet<string>;
}

/**
 * A session that asks for something is shown at once, snoozed or not. One whose time has come
 * stands with those that need you until it is opened.
 */
export function withSnooze(
  activityOf: SidebarSessionActivityResolver,
  { asleep, back }: SnoozedSessions,
): SidebarSessionActivityResolver {
  if (asleep.size === 0 && back.size === 0) return activityOf;
  return (task) => {
    const activity = activityOf(task);
    if (activity?.category === "needs-you") return activity;
    if (back.has(task.id)) return { category: "needs-you", label: "Back from snooze" };
    const until = asleep.get(task.id);
    if (!until || activity?.category === "running") return activity;
    return { category: null, label: snoozeTime(until, new Date()) };
  };
}
