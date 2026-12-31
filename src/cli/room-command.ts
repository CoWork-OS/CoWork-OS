import { teamRoomClient } from "../shared/team-room-client";
import { roomId } from "../shared/team-room";

export const roomUsage =
  "cowork room read <room> [query] | wait <room> [after] | post <room> <key> <message> | receipt <room> <key> --remote";
export function roomCommand(
  [op, room, key, ...words]: string[],
  send: Parameters<typeof teamRoomClient>[1],
) {
  const client = teamRoomClient(room, send);
  if (op === "read") return client.read([key, ...words].join(" ").trim() || undefined);
  if (op === "wait" && !words.length) return client.wait(key ? roomId.parse(key) : undefined);
  if (op === "receipt" && !words.length) return client.receipt(key);
  if (op === "post" && words.length) return client.post(words.join(" "), key);
  throw new Error(roomUsage);
}
