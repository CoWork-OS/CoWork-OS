import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

/** "today 09:00", "tomorrow 09:00", "Tue 09:00", a date for later runs, or "overdue since …". */
export function formatNextRun(
  timestamp: number,
  now = Date.now(),
  language: SupportedLanguage = "en",
): string {
  const when = new Date(timestamp);
  const time = when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const startOfDay = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((startOfDay(when) - startOfDay(new Date(now))) / 86_400_000);
  // A missed run (scheduler off or asleep) is overdue, not "today".
  if (timestamp < now - 60_000) {
    if (days === 0) return translate(language, "bots.nextRun.overdueSince", { time });
    return translate(language, "bots.nextRun.overdueSinceDate", {
      date: when.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
    });
  }
  if (days <= 0) return translate(language, "bots.nextRun.today", { time });
  if (days === 1) return translate(language, "bots.nextRun.tomorrow", { time });
  if (days < 7) return `${when.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return when.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
