import { randomUUID } from "node:crypto";
import { it, expect, vi } from "vitest";
import { roomCommand } from "../room-command";
import { ROOM } from "../../shared/team-room";

it("limits room commands to public client operations and preserves retry IDs", async () => {
  const send = vi.fn().mockResolvedValue({});
  const id = randomUUID(),
    key = randomUUID();
  await roomCommand(["post", id, key, "Ready", "to", "go"], send);
  await roomCommand(["read", id, "Ready"], send);
  await roomCommand(["wait", id, key], send);
  await roomCommand(["receipt", id, key], send);
  expect(send.mock.calls).toEqual([
    [ROOM.external, { id, command: { kind: "message", text: "Ready to go", key } }],
    [ROOM.external, { id, command: { kind: "read", query: "Ready" } }],
    [ROOM.external, { id, command: { kind: "wait", after: key, timeout: 5000 } }],
    [ROOM.external, { id, command: { kind: "receiptQuery", message: key } }],
  ]);
  expect(() => roomCommand(["post", id, "oops", "Text"], send)).toThrow();
  expect(() => roomCommand(["stop", id], send)).toThrow();
  expect(send).toHaveBeenCalledTimes(4);
});
