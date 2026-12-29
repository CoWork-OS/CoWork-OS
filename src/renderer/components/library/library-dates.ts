const DAY_MS = 86_400_000;

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const daysAgo = (timestamp: number, now: number) =>
  Math.round((startOfDay(new Date(now)) - startOfDay(new Date(timestamp))) / DAY_MS);

/** The heading a file is listed under: a day while it is recent, then its month. */
export function libraryPeriod(timestamp: number, now = Date.now()): string {
  const days = daysAgo(timestamp, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Previous 7 days";
  const date = new Date(timestamp);
  return date.toLocaleDateString(undefined, {
    month: "long",
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" as const }),
  });
}

/** What the heading leaves open: the time for today and yesterday, the day for anything older. */
export function libraryFileTime(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp);
  return daysAgo(timestamp, now) <= 1
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Files arrive newest first, so files of one period follow each other, also across pages. */
export function groupByPeriod<T extends { modifiedAt: number }>(
  files: readonly T[],
  now = Date.now(),
): { period: string; files: T[] }[] {
  const groups: { period: string; files: T[] }[] = [];
  for (const file of files) {
    const period = libraryPeriod(file.modifiedAt, now);
    const last = groups.at(-1);
    if (last?.period === period) last.files.push(file);
    else groups.push({ period, files: [file] });
  }
  return groups;
}
