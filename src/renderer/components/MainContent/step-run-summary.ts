import { friendlyToolLaneCompletedLabel } from "../../utils/timeline-tool-labels";
import { activityIconKindForTool, type ActivityIconKind } from "../timeline/activity-icons";

/** One thing the agent did, as far as the line for a finished run of steps needs to know. */
export interface StepAction {
  kind: "create" | "edit" | "read" | "search" | "web" | "command" | "tool" | "denied";
  /** The file it was about. The same file read or changed twice counts once. */
  file?: string;
  /** For a tool without a kind of its own: what it did, "Created event". */
  label?: string;
  icon?: ActivityIconKind;
}

const READ_TOOLS = new Set([
  "read_file",
  "read_files",
  "list_directory",
  "glob",
  "get_file_info",
  "count_text",
]);
const COMMAND_TOOLS = new Set(["run_command", "run_skill", "execute_code"]);

export function stepActionForTool(tool: string, file?: string): StepAction {
  if (tool === "write_file") return { kind: "create", file };
  if (tool === "edit_file") return { kind: "edit", file };
  // A folder that was listed is no file to name.
  if (READ_TOOLS.has(tool)) return { kind: "read", file: tool === "read_file" ? file : undefined };
  if (COMMAND_TOOLS.has(tool)) return { kind: "command" };
  const icon = activityIconKindForTool(tool);
  if (icon === "search") return { kind: "search" };
  if (icon === "web") return { kind: "web" };
  return { kind: "tool", label: friendlyToolLaneCompletedLabel(tool, false), icon };
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** The end of a path, "/" or "\" apart, so one file named in two ways is still one file. */
function isSameFile(left: string, right: string): boolean {
  const [short, long] = [left, right]
    .map((file) => file.replace(/\\/g, "/").replace(/^\.\//, ""))
    .sort((a, b) => a.length - b.length);
  return short === long || long.endsWith(`/${short}`);
}

function distinctFiles(actions: StepAction[]): string[] {
  const files: string[] = [];
  for (const { file } of actions) {
    if (file && !files.some((known) => isSameFile(known, file))) files.push(file);
  }
  return files;
}

function describeFiles(actions: StepAction[], verb: string, manyVerb = verb): string {
  const files = distinctFiles(actions);
  const unnamed = actions.filter(({ file }) => !file).length;
  const count = files.length + unnamed;
  if (count === 0) return "";
  if (count === 1 && files.length === 1) {
    return `${verb} ${files[0].split(/[\\/]/).filter(Boolean).at(-1) ?? files[0]}`;
  }
  return `${manyVerb} ${plural(count, "file")}`;
}

/**
 * A finished run in a few words: "Edited 2 files, ran 19 commands". Undefined when nothing in it
 * has a name.
 */
export function summarizeStepActions(
  actions: readonly StepAction[],
): { label: string; icon: ActivityIconKind } | undefined {
  const of = (kind: StepAction["kind"]) => actions.filter((action) => action.kind === kind);
  // A new file that was changed again is still one new file.
  const created = distinctFiles(of("create"));
  const edited = of("edit").filter(
    ({ file }) => !file || !created.some((known) => isSameFile(known, file)),
  );
  const denied = of("denied").length;
  const tools = of("tool");
  const toolLabels = [...new Set(tools.map(({ label }) => label ?? ""))].filter(Boolean);
  const parts: Array<{ text: string; icon: ActivityIconKind }> = [
    { text: describeFiles(of("create"), "created"), icon: "write" },
    { text: describeFiles(edited, "edited"), icon: "write" },
    { text: describeFiles(of("read"), "read", "explored"), icon: "read" },
    {
      text: of("search").length ? plural(of("search").length, "search", "searches") : "",
      icon: "search",
    },
    { text: of("web").length ? plural(of("web").length, "web lookup") : "", icon: "web" },
    {
      text: of("command").length ? `ran ${plural(of("command").length, "command")}` : "",
      icon: "command",
    },
    {
      text:
        toolLabels.length === 1
          ? toolLabels[0].charAt(0).toLowerCase() + toolLabels[0].slice(1)
          : tools.length
            ? `used ${plural(tools.length, "tool")}`
            : "",
      icon: toolLabels.length === 1 ? (tools[0].icon ?? "tool") : "tool",
    },
    // The person said no to something: worth seeing without opening the line.
    { text: denied ? `${plural(denied, "request")} denied` : "", icon: "approval" },
  ];
  const shown = parts.filter(({ text }) => text);
  if (shown.length === 0) return undefined;
  const label = shown.map(({ text }) => text).join(", ");
  return { label: label.charAt(0).toUpperCase() + label.slice(1), icon: shown[0].icon };
}
