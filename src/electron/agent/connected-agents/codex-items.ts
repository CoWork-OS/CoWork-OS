/** What Codex's app server reports about a turn, in the form that AgentTurn and the cards read. */
import { isRecord, text } from "./rpc";

type Fields = Record<string, unknown>;

export const records = (value: unknown): Fields[] =>
  (Array.isArray(value) ? value : []).filter(isRecord);
export const fields = (value: unknown): Fields => (isRecord(value) ? value : {});

/** Splits a line as a POSIX shell does. Undefined when it isn't complete. */
export function splitWords(line: string): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined;
  let quote = "";
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === quote) {
        quote = "";
      } else if (quote === '"' && char === "\\" && /["\\$`]/.test(line[index + 1] ?? "")) {
        word += line[(index += 1)];
      } else {
        word += char;
      }
    } else if (char === "'" || char === '"') {
      quote = char;
      word ??= "";
    } else if (/\s/.test(char)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else {
      if (char === "\\" && index + 1 >= line.length) return undefined;
      word = (word ?? "") + (char === "\\" ? line[(index += 1)] : char);
    }
  }
  if (quote) return undefined;
  if (word !== undefined) words.push(word);
  return words;
}

/** Codex wraps every command in the person's shell: `/bin/zsh -lc "…"`. The script is what counts. */
export function plainCommand(line: string, windows = process.platform === "win32"): string {
  const words = windows ? undefined : splitWords(line);
  return words?.length === 3 && /(?:^|\/)(?:ba|z|da)?sh$/.test(words[0]) && /^-l?c$/.test(words[1])
    ? words[2]
    : line;
}

/** What Codex wants to type into a command that is still running: `write_stdin --session-id 1 '…'`. */
export function typedInput(line: string): string | undefined {
  const words = splitWords(line);
  return words?.length === 4 && words[0] === "write_stdin" ? words[3] : undefined;
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

/** The old and the new lines of each part of a unified diff. */
export function readHunks(diff: string): Array<{ oldText: string; newText: string }> {
  const lines = diff.split("\n");
  const hunks: Array<{ oldText: string; newText: string }> = [];
  for (let index = 0; index < lines.length;) {
    const head = HUNK.exec(lines[index++]);
    if (!head) continue;
    let old = Number(head[1] ?? 1);
    let fresh = Number(head[2] ?? 1);
    const before: string[] = [];
    const after: string[] = [];
    while (index < lines.length && (old > 0 || fresh > 0)) {
      const line = lines[index++];
      if (line.startsWith("\\")) continue; // "No newline at end of file"
      if (!line.startsWith("+")) {
        before.push(line.slice(1));
        old -= 1;
      }
      if (!line.startsWith("-")) {
        after.push(line.slice(1));
        fresh -= 1;
      }
    }
    hunks.push({ oldText: before.join("\n"), newText: after.join("\n") });
  }
  return hunks;
}

/** Between two changed places of a file. */
const GAP = "\n⋯\n";

/**
 * One patch can write, delete and move files. Each kind is an action of its own, because the
 * person's rules can treat them differently.
 */
function fileChanges(id: string, changes: Fields[]): Fields[] {
  const parts = { edit: [] as Fields[], delete: [] as Fields[], move: [] as Fields[] };
  for (const change of changes) {
    const { type, move_path: to } = fields(change.kind);
    parts[type === "delete" ? "delete" : text(to) ? "move" : "edit"].push(change);
  }
  return Object.entries(parts).flatMap(([kind, own]) => {
    if (own.length === 0) return [];
    const content = own.flatMap((change) => {
      const path = text(change.path);
      const diff = text(change.diff);
      const { type } = fields(change.kind);
      if (type === "add") return [{ type: "diff", path, newText: diff }];
      if (type === "delete") return [{ type: "diff", path, oldText: diff, newText: "" }];
      const hunks = readHunks(diff);
      // Something it says in another way is still shown, as it is.
      if (hunks.length === 0 && diff.trim() && kind === "edit") {
        return [{ type: "diff", path, oldText: "", newText: diff }];
      }
      if (hunks.length === 0) return [];
      const joined = (side: "oldText" | "newText") => hunks.map((hunk) => hunk[side]).join(GAP);
      return [{ type: "diff", path, oldText: joined("oldText"), newText: joined("newText") }];
    });
    const paths = own.flatMap((change) => [text(change.path), text(fields(change.kind).move_path)]);
    return [
      {
        toolCallId: `${id}:${kind}`,
        kind,
        title: `${kind} files`,
        content,
        locations: paths.filter(Boolean).map((path) => ({ path })),
      },
    ];
  });
}

/**
 * Codex's own helpers for reading what a server offers are reported as a server named "codex". A
 * person's server can have that name too.
 */
export const isOwnServer = (item: Fields): boolean =>
  text(item.server) === "codex" &&
  /^(?:list_mcp_resources|list_mcp_resource_templates|read_mcp_resource)$/.test(text(item.tool));

export const serverToolTitle = (server: string, tool: string): string => `mcp__${server}__${tool}`;

/** A tool of a server. Its input is kept apart, so that a "command" or "path" in it stays input. */
export const serverToolCall = (server: string, tool: string, args: unknown): Fields => ({
  kind: "other",
  title: serverToolTitle(server, tool),
  rawInput: { providerIdentifier: server, toolName: tool, args: fields(args) },
});

const toolOutput = (item: Fields): string =>
  text(fields(item.error).message) ||
  records(fields(item.result).content)
    .map((part) => text(part.text))
    .filter(Boolean)
    .join("\n");

function describeItem(item: Fields): Fields[] {
  const toolCallId = text(item.id);
  switch (item.type) {
    case "commandExecution": {
      const command = plainCommand(text(item.command));
      return [
        {
          toolCallId,
          kind: "execute",
          title: command,
          rawInput: { command, cwd: text(item.cwd) },
          rawOutput: { output: text(item.aggregatedOutput), exit_code: item.exitCode },
        },
      ];
    }
    case "fileChange":
      return fileChanges(toolCallId, records(item.changes));
    case "mcpToolCall":
      return [
        {
          toolCallId,
          ...(isOwnServer(item)
            ? { kind: "other", title: text(item.tool) }
            : serverToolCall(text(item.server), text(item.tool), item.arguments)),
          rawOutput: { output: toolOutput(item) },
        },
      ];
    case "webSearch": {
      const action = fields(item.action);
      const url = text(action.url);
      const query = text(item.query) || text(action.query);
      return [
        { toolCallId, kind: "fetch", title: "Web search", rawInput: url ? { url } : { query } },
      ];
    }
    case "imageView":
      return [
        { toolCallId, kind: "read", title: "View a picture", locations: [{ path: item.path }] },
      ];
    case "imageGeneration":
      return [{ toolCallId, kind: "other", title: "Make a picture" }];
    case "collabAgentToolCall":
      return item.tool === "spawnAgent"
        ? [{ toolCallId, kind: "think", title: "Start a helper" }]
        : [];
    case "subAgentActivity":
      return item.kind === "started"
        ? [{ toolCallId, kind: "think", title: "Start a helper" }]
        : [];
    default:
      return [];
  }
}

/** The steps that one item stands for: none for what is no step, several for a mixed patch. */
export function itemUpdates(item: Fields, done: boolean): Fields[] {
  const failed = item.status === "failed" || item.status === "declined";
  return describeItem(item).map((update) => ({
    ...update,
    sessionUpdate: done ? "tool_call_update" : "tool_call",
    status: done ? (failed ? "failed" : "completed") : "in_progress",
  }));
}

/** The messages of an earlier conversation, as updates in their order. */
export function earlierUpdates(turns: unknown): Fields[] {
  return records(turns)
    .flatMap((turn) => records(turn.items))
    .flatMap((item): Fields[] => {
      const messageId = text(item.id);
      if (item.type === "agentMessage" || item.type === "plan") {
        const content = { type: "text", text: text(item.text) };
        return [{ sessionUpdate: "agent_message_chunk", messageId, content }];
      }
      if (item.type !== "userMessage") return itemUpdates(item, true).slice(0, 1);
      return records(item.content).map((part) => ({
        sessionUpdate: "user_message_chunk",
        messageId,
        content: /image/i.test(text(part.type))
          ? { type: "image" }
          : { type: "text", text: text(part.text) },
      }));
    });
}
