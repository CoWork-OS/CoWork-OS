import { createHash } from "node:crypto";
import { pinnedFetch } from "../security/pinned-fetch";
import type { RoomLog } from "./room-log";

// The desktop operator sets the destination. A room member cannot supply a URL.
function endpoint() {
  const raw = process.env.COWORK_ROOM_WEBHOOK_URL;
  if (!raw) return;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return;
    return {
      url: url.href,
      origin: url.origin,
      hash: createHash("sha256").update(url.href).digest("hex"),
    };
  } catch {
    return;
  }
}
export function hookStatus(room: RoomLog) {
  const dest = endpoint();
  if (!dest || room.me.role !== "owner") return;
  return { origin: dest.origin, enabled: room.record.hook?.hash === dest.hash };
}
export function setHook(room: RoomLog, enabled: boolean) {
  const dest = endpoint();
  if (!dest || room.me.role !== "owner" || room.expired || room.stopped)
    throw new Error("Webhook unavailable.");
  const hook = enabled ? { hash: dest.hash, through: room.events.length } : undefined;
  room.store.save({ ...room.record, hook });
  room.record.hook = hook;
  return { updated: true };
}
const sending = new WeakSet<RoomLog>();
export async function publishHook(room: RoomLog, send = pinnedFetch) {
  const dest = endpoint(),
    hook = room.record.hook;
  if (
    !dest ||
    !hook ||
    hook.hash !== dest.hash ||
    room.me.role !== "owner" ||
    room.paused ||
    room.stopped ||
    room.expired ||
    sending.has(room)
  )
    return;
  const batch = room.events.slice(hook.through, hook.through + 64);
  if (!batch.length) return;
  sending.add(room);
  try {
    const messages = batch.flatMap((e) =>
      e.data.kind === "message" && !e.data.target ? [{ id: e.id, from: e.from, time: e.time }] : [],
    );
    if (messages.length) {
      const payload = { room: room.c.id, messages };
      const response = await send(
        dest.url,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          redirect: "manual",
          signal: AbortSignal.timeout(5000),
          body: JSON.stringify({ payload, signature: room.store.sign(payload) }),
        },
        true,
        { allowLoopback: false },
      );
      await response.body?.cancel();
      if (!response.ok) throw new Error("Webhook declined.");
    }
    if (room.record.hook !== hook) return;
    const updated = { ...hook, through: hook.through + batch.length };
    room.store.save({ ...room.record, hook: updated });
    room.record.hook = updated;
  } finally {
    sending.delete(room);
  }
}
