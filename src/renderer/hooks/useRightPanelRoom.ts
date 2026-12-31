import { useLayoutEffect, type RefObject } from "react";

/** What to remember about the task panel's room between renders and views. */
export interface RightPanelRoom {
  crowdedOut: boolean;
  /** The app closed the panel to make room, so the app opens it again. */
  closedForRoom: boolean;
}

export const INITIAL_RIGHT_PANEL_ROOM: RightPanelRoom = { crowdedOut: false, closedForRoom: false };

export function updateRightPanelRoom(
  room: RightPanelRoom,
  { crowdedOut, open }: { crowdedOut: boolean; open: boolean },
): { room: RightPanelRoom; change: "close" | "open" | null } {
  if (open && crowdedOut && !room.crowdedOut) {
    return { room: { crowdedOut, closedForRoom: true }, change: "close" };
  }
  // The person opened it (floating), so whether it is open is their choice again.
  if (open) return { room: { crowdedOut, closedForRoom: false }, change: null };
  if (!crowdedOut && room.closedForRoom) {
    return { room: { crowdedOut, closedForRoom: false }, change: "open" };
  }
  return { room: { ...room, crowdedOut }, change: null };
}

/**
 * When a file or a narrow window leaves no room for a docked panel, closes it rather than drop it
 * over the file or the conversation; the title-bar button then opens it floating. Once there is
 * room again (wider window, file closed) a panel closed this way comes back. Runs before paint, so
 * the panel never flashes over the page.
 */
export function useRightPanelRoom({
  roomRef,
  crowdedOut,
  open,
  onClose,
  onOpen,
}: {
  roomRef: RefObject<RightPanelRoom>;
  crowdedOut: boolean;
  open: boolean;
  onClose: () => void;
  onOpen?: () => void;
}): void {
  useLayoutEffect(() => {
    const { room, change } = updateRightPanelRoom(roomRef.current, { crowdedOut, open });
    roomRef.current = room;
    if (change === "close") onClose();
    if (change === "open") onOpen?.();
  }, [crowdedOut, onClose, onOpen, open, roomRef]);
}
