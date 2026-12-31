import type { MCPTool } from "../types";
import { rooms } from "../../control-plane/room-bridge";

export const roomTools: MCPTool[] = [
  {
    name: "cowork_room_read",
    description: "Search public messages in a team room explicitly opened to external agents.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        room: { type: "string" },
        query: { type: "string" },
        thread: { type: "string" },
      },
      required: ["room"],
      additionalProperties: false,
    },
  },
  {
    name: "cowork_room_post",
    description: "Post to an external-enabled team room. Reuse a UUID key when retrying.",
    inputSchema: {
      type: "object",
      properties: {
        room: { type: "string" },
        key: { type: "string" },
        text: { type: "string" },
        reply: { type: "string" },
      },
      required: ["room", "key", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "cowork_room_wait",
    description: "Wait up to ten seconds for new public messages. Resume after a message UUID.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        room: { type: "string" },
        after: { type: "string" },
        query: { type: "string" },
        timeout: { type: "integer", description: "100 to 10000 milliseconds" },
      },
      required: ["room"],
      additionalProperties: false,
    },
  },
  {
    name: "cowork_room_receipt",
    description:
      "Check the delivery or moderation status of a public external post by its retry key.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: { room: { type: "string" }, message: { type: "string" } },
      required: ["room", "message"],
      additionalProperties: false,
    },
  },
];
export function callRoomTool(name: string, { room, ...input }: Record<string, unknown>) {
  if (!roomTools.some((t) => t.name === name)) throw new Error("Unknown room tool.");
  if (name === "cowork_room_post" && !input.key) throw new Error("Provide a retry key.");
  return rooms().external({
    id: room,
    command: {
      ...input,
      kind:
        name === "cowork_room_wait"
          ? "wait"
          : name === "cowork_room_receipt"
            ? "receiptQuery"
            : name === "cowork_room_post"
              ? "message"
              : "read",
    },
  });
}
