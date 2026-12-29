import type { OutsideChat } from "../../../shared/outside-chats";

const words = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();

/** The last two parts of a folder, which usually say which project it is. */
export const shortFolder = (folder: string): string =>
  folder
    .split(/[\\/]+/)
    .filter(Boolean)
    .slice(-2)
    .join("/") || folder;

/** Every word has to be in the title or the folder, in any order. */
export function filterChats(
  chats: readonly OutsideChat[],
  query: string,
  projectFolder?: string,
): OutsideChat[] {
  const wanted = words(query).split(" ").filter(Boolean);
  return chats.filter((chat) => {
    if (projectFolder && chat.folder !== projectFolder) return false;
    const text = words(`${chat.title} ${chat.folder}`);
    return wanted.every((word) => text.includes(word));
  });
}

/** "5 min", "3 h", "Yesterday" or a date; "" when the program didn't say. */
export function chatAge(at: number, now = Date.now()): string {
  if (!at) return "";
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
