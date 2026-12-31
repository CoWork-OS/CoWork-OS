/** A folder for a project the person described without choosing one: `~/CoWork Projects/<name>`. */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describePathProblem } from "./project-paths";

export const PROJECTS_FOLDER_NAME = "CoWork Projects";

const NAME_LENGTH = 60;
const MAX_COPIES = 500;
/** Names Windows keeps for devices, also with an extension. */
const DEVICE_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** One folder name that every system takes, whatever the project is called. */
export function folderNameFor(name: string): string {
  const plain = name
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, " ")
    .replace(/\s+/g, " ");
  const short = [...plain.trim()].slice(0, NAME_LENGTH).join("");
  // No hidden folder, no `..`, and Windows drops a dot or a space at the end.
  const folder = short.replace(/^[.\s]+|[.\s…]+$/g, "");
  if (!folder) return "Project";
  return DEVICE_NAME.test(folder) ? `Project ${folder}` : folder;
}

/** Makes a new empty folder in `root`. One that is there already is never used again. */
export async function makeProjectFolder(root: string, name: string): Promise<string> {
  const base = folderNameFor(name);
  try {
    await fs.mkdir(root, { recursive: true });
    for (let copy = 1; copy <= MAX_COPIES; copy += 1) {
      const folder = path.join(root, copy === 1 ? base : `${base} ${copy}`);
      try {
        await fs.mkdir(folder);
        return folder;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  } catch (error) {
    throw new Error(`The project folder could not be made. ${describePathProblem(error)}`, {
      cause: error,
    });
  }
  throw new Error("There are many projects with this name. Choose a folder yourself.");
}
