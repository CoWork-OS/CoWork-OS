/**
 * Codex saves "always allow" answers as rules in files, and runs what they match outside its
 * sandbox without a question, whatever it was started with. Its app server can't ignore them, so
 * with Ask for approval CoWork looks for them first. It reads these files only for that.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fields, records } from "./codex-items";
import { text } from "./rpc";

const MAX_RULE_FILE = 2 * 1024 * 1024;

/** What a rule may decide and still never let something through by itself. */
const HARMLESS: Record<string, readonly string[]> = {
  prefix_rule: ["prompt", "forbidden"],
  network_rule: ["prompt", "forbidden", "deny"],
};
/** It only says where a program is. */
const NO_DECISION = "host_executable";

/** Words, strings and signs, without comments. A string starts with a quote. */
function readTokens(source: string): string[] {
  const token =
    /#[^\n]*|("""|''')(?:\\[\s\S]|(?!\1)[\s\S])*\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\w+|\S/g;
  return (source.match(token) ?? []).filter((found) => !found.startsWith("#"));
}

/**
 * Whether a rule file can let anything run without a question. The files are small programs, so
 * whatever is not plainly a rule that asks or forbids counts as one that allows.
 */
export function allowsWithoutAsking(source: string): boolean {
  const tokens = readTokens(source);
  for (let index = 0; index < tokens.length;) {
    const name = tokens[index];
    if ((name !== NO_DECISION && !Object.hasOwn(HARMLESS, name)) || tokens[index + 1] !== "(") {
      return true;
    }
    let depth = 0;
    let decision = "allow"; // Codex's own default.
    index += 1;
    do {
      const token = tokens[index];
      if (token === undefined) return true;
      if (/^[([{]$/.test(token)) depth += 1;
      else if (/^[)\]}]$/.test(token)) depth -= 1;
      else if (depth === 1 && token === "decision" && tokens[index + 1] === "=") {
        const plain = /^[,)]$/.test(tokens[index + 3] ?? "");
        decision = plain ? tokens[index + 2].replace(/^(["'])([a-z]+)\1$/, "$2") : "allow";
      }
      index += 1;
    } while (depth > 0);
    if (name !== NO_DECISION && !HARMLESS[name].includes(decision)) return true;
  }
  return false;
}

/** The folders whose rules count here: those of every settings file that Codex uses. */
export function ruleFolders(config: unknown, codexHome: string): string[] {
  const folders = records(fields(config).layers).flatMap((layer) => {
    if (layer.disabledReason) return []; // A project the person hasn't trusted in Codex.
    const { file, dotCodexFolder } = fields(layer.name);
    return [text(dotCodexFolder), text(file) && path.dirname(text(file))];
  });
  const absolute = [codexHome, ...folders].filter((folder) => path.isAbsolute(folder));
  return [...new Set(absolute)].map((folder) => path.join(folder, "rules"));
}

/** The first file with a rule that allows something without asking, or that can't be read. */
export async function findAllowingRules(folders: readonly string[]): Promise<string | undefined> {
  for (const folder of folders) {
    let names: string[];
    try {
      names = await fs.readdir(folder);
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes(text(fields(error).code))) continue;
      return folder;
    }
    for (const name of names.filter((entry) => entry.endsWith(".rules")).sort()) {
      const file = path.join(folder, name);
      try {
        if ((await fs.stat(file)).size > MAX_RULE_FILE) return file;
        if (allowsWithoutAsking(await fs.readFile(file, "utf8"))) return file;
      } catch {
        return file;
      }
    }
  }
  return undefined;
}
