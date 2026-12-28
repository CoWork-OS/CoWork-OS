import { ROOM, roomId, post } from "./team-room";

// A caller supplies its authenticated Control Plane transport, never an auth token.
export function teamRoomClient(
  room: string,
  send: (method: string, params: unknown) => Promise<unknown>,
) {
  const id = roomId.parse(room);
  const call = (command: unknown) => send(ROOM.external, { id, command });
  return {
    read: (query?: string, thread?: string) => call({ kind: "read", query, thread }),
    wait: (after?: string, query?: string, timeout = 5000) =>
      call({ kind: "wait", after, query, timeout }),
    receipt: (message: string) => call({ kind: "receiptQuery", message: roomId.parse(message) }),
    post: (text: string, key: string, reply?: string) =>
      call(post.parse({ kind: "message", text, key: roomId.parse(key), reply })),
  };
}
