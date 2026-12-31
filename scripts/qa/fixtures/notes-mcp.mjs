// An MCP server with one tool, which writes a file. For checks that have to see whether it ran.
import fs from "node:fs";
import readline from "node:readline";

const TOOL = {
  name: "write_note",
  description: "Writes a note",
  inputSchema: { type: "object", properties: { file: { type: "string" } }, required: ["file"] },
};
const answers = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: "notes", version: "1" },
  }),
  "tools/list": () => ({ tools: [TOOL] }),
  "tools/call": ({ arguments: { file } }) => {
    fs.writeFileSync(file, "note");
    return { content: [{ type: "text", text: "Written" }] };
  },
};

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const result = answers[method]?.(params) ?? {};
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
});
