import type { LLMMessage } from "../../types";

/** A persisted parallel call may have one user result message per tool. */
export function parallelReadExchange(id: string, path: string, result = "contents"): LLMMessage[] {
  return [
    {
      role: "assistant",
      content: [
        { type: "text", text: "I’ll inspect both files." },
        { type: "tool_use", id: id + "-a", name: "read_file", input: { path } },
        { type: "tool_use", id: id + "-b", name: "read_file", input: { path: "other.ts" } },
      ],
    },
    { role: "user", content: [{ type: "tool_result", tool_use_id: id + "-a", content: result }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: id + "-b", content: "other" }] },
  ];
}
