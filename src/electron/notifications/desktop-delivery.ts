import type { NotificationSound } from "../../shared/types";
import { NativeNotificationCenter } from "./NativeNotificationCenter";
import type { NotificationEvent } from "./service";

export interface DesktopNotificationInput {
  id: string;
  title: string;
  message: string;
  type?: string;
  taskId?: string;
  /** The person's chosen alert sound; absent plays the system default. */
  sound?: NotificationSound;
}

/**
 * Desktop alerts go through the operating system's notification center only.
 * CoWork draws no banners of its own: when the system declines or fails to
 * deliver one, the alert stays in the in-app notification inbox.
 */
export function showDesktopNotification(notification: DesktopNotificationInput): boolean {
  return NativeNotificationCenter.getInstance().show(notification);
}

/** Withdraws the desktop alerts of inbox entries that were read or removed. */
export function withdrawSettledNotifications(event: NotificationEvent): void {
  if (event.type === "added") return;
  const changed = event.notification ? [event.notification] : (event.notifications ?? []);
  const settled = event.type === "updated" ? changed.filter((item) => item.read) : changed;
  if (settled.length === 0) return;
  NativeNotificationCenter.getInstance().withdraw(settled.map((item) => item.id));
}
