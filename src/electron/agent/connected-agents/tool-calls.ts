/** Reads what an agent says about its tool calls, and names it the way CoWork's own tools do. */
import * as path from "node:path";
import { relativePathEscapes } from "../../utils/path-containment";
import { resolveInWorkspace } from "../claude-code/turn-files";
import { isRecord, text } from "./rpc";

const MAX_EVENT_TEXT = 20_000;
/** More files than this in one action are not looked at, so such an action is refused. */
export const MAX_PATHS = 500;

export interface FileChange {
  path: string;
  /** Undefined for a new file. */
  before?: string;
  after: string;
}

export interface AgentToolCall {
  id: string;
  kind: string;
  title: string;
  status: string;
  input: Record<string, unknown>;
  command: string;
  /** Where the command runs, when the agent names a folder. */
  folder: string;
  url: string;
  query: string;
  /** As the agent wrote them; relative ones start at the session's folder. */
  paths: string[];
  changes: FileChange[];
  output: string;
  exitCode?: number;
}

type Update = Record<string, unknown>;

/** Some file tools call their operation "command". It is not one, and the path is what counts. */
const FILE_OPERATION = /^(?:view|create|str_replace|insert|undo_edit|write|edit|delete)$/;

/** Where a move or a copy goes. */
const DESTINATION = [
  "destination",
  "destination_path",
  "destinationPath",
  "dest",
  "destPath",
  "new_path",
  "newPath",
  "move_path",
  "movePath",
  "target_path",
  "targetPath",
];

const first = (record: Update, ...keys: string[]): string => {
  for (const key of keys) if (text(record[key]).trim()) return text(record[key]);
  return "";
};

function commandOf(input: Update): string {
  const { args } = input;
  const program = first(input, "command", "cmd");
  // With separate arguments the first part alone would hide what runs.
  const separate = program && Array.isArray(args) && args.length > 0;
  const command = separate ? [program, ...args] : input.command;
  if (Array.isArray(command)) {
    const words = command.map(String);
    // A shell with its script: the script is what matters.
    if (words.length === 3 && /(?:^|\/)(?:ba|z|da)?sh$/.test(words[0]) && /^-l?c$/.test(words[1])) {
      return words[2];
    }
    return words
      .map((word) => (/^[\w./:=@%+,-]+$/.test(word) ? word : JSON.stringify(word)))
      .join(" ");
  }
  return program;
}

/** The latest state of each field, as later updates replace earlier ones. */
export function mergeUpdate(known: Update | undefined, update: Update): Update {
  const merged: Update = { ...known };
  for (const [key, value] of Object.entries(update)) {
    if (value === undefined || value === null) continue;
    // An empty input says that nothing is known yet.
    if (key === "rawInput" && isRecord(value) && Object.keys(value).length === 0) continue;
    merged[key] = value;
  }
  return merged;
}

export function readToolCall(update: Update): AgentToolCall {
  const input = isRecord(update.rawInput) ? update.rawInput : {};
  const raw = isRecord(update.rawOutput) ? update.rawOutput : {};
  const details = isRecord(raw.metadata) ? raw.metadata : {};
  const content = (Array.isArray(update.content) ? update.content : []).filter(isRecord);
  const changes = content.flatMap((item) =>
    item.type === "diff" && text(item.path)
      ? [
          {
            path: text(item.path),
            ...(typeof item.oldText === "string" ? { before: item.oldText } : {}),
            after: text(item.newText),
          },
        ]
      : [],
  );
  const said = content
    .flatMap((item) => (isRecord(item.content) ? [text(item.content.text)] : []))
    .filter(Boolean)
    .join("\n");
  const locations = (Array.isArray(update.locations) ? update.locations : []).filter(isRecord);
  const paths = [
    ...changes.map((change) => change.path),
    ...locations.map((location) => text(location.path)),
    first(input, "filePath", "file_path", "filepath", "notebook_path", "path"),
    ...DESTINATION.map((key) => text(input[key])),
  ].filter((value) => value.trim());
  const operation = commandOf(input);
  const command = paths.length > 0 && FILE_OPERATION.test(operation) ? "" : operation;
  const exit = [raw.exit_code, raw.exitCode, details.exit].find((code) => typeof code === "number");
  return {
    id: text(update.toolCallId),
    kind: text(update.kind) || (command ? "execute" : "other"),
    title: text(update.title)
      .replace(/[\p{C}\s]+/gu, " ")
      .trim(),
    status: text(update.status),
    input,
    command,
    folder: first(input, "workdir", "working_directory", "cwd"),
    url: first(input, "url"),
    query: first(input, "query", "pattern"),
    paths: [...new Set(paths)].slice(0, MAX_PATHS + 1),
    changes,
    output:
      said ||
      text(update.rawOutput) ||
      first(raw, "output", "formatted_output", "aggregated_output", "stdout", "error"),
    ...(typeof exit === "number" ? { exitCode: exit } : {}),
  };
}

export const changesFiles = (call: AgentToolCall): boolean =>
  !call.command && (["edit", "delete", "move"].includes(call.kind) || call.changes.length > 0);

/** A tool's name and input as the native tools show them, so the timeline reads the same. */
export function describeToolCall(
  call: AgentToolCall,
  cwd: string,
  isNew: boolean,
): { tool: string; input: Record<string, unknown> } {
  const cut = (value: string) => value.slice(0, MAX_EVENT_TEXT);
  const file = cut(call.paths[0] ?? "");
  if (call.command) return { tool: "run_command", input: { command: cut(call.command), cwd } };
  if (call.kind === "delete") return { tool: "delete_file", input: { path: file } };
  if (call.kind !== "move" && changesFiles(call)) {
    const change = call.changes[0];
    const { input } = call;
    const after = change?.after ?? first(input, "content", "newString", "new_string");
    return isNew
      ? { tool: "write_file", input: { path: file, content: cut(after) } }
      : {
          tool: "edit_file",
          input: {
            file_path: file,
            old_string: cut(change?.before ?? first(input, "oldString", "old_string")),
            new_string: cut(after),
          },
        };
  }
  if (call.kind === "read" && file) return { tool: "read_file", input: { path: file } };
  if (call.kind === "search")
    return { tool: "grep", input: { pattern: cut(call.query), path: file } };
  if (call.url) return { tool: "web_fetch", input: { url: cut(call.url) } };
  if (call.kind === "fetch" && call.query) {
    return { tool: "web_search", input: { query: cut(call.query) } };
  }
  return { tool: (call.title || call.kind).slice(0, 80), input: {} };
}

/** An absolute path inside the session's folder stays short in what the person reads. */
export function shortPath(file: string, cwd: string): string {
  const relative = path.relative(cwd, resolveInWorkspace(cwd, file));
  return relative && !relativePathEscapes(relative) ? relative : file;
}
