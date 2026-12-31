import type { RoomService } from "./room-service";

// Keep the tool runtime independent of the desktop and headless boot sequences.
let current: RoomService | undefined;
export function bindRooms(service: RoomService) {
  current?.close();
  current = service;
  service.start();
}
export function closeRooms() {
  current?.close();
  current = undefined;
}
export function rooms() {
  if (!current) throw new Error("Team rooms unavailable.");
  return current;
}
