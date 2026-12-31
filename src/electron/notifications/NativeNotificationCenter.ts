import { Notification } from "electron";
import { toPlainAnswerText } from "../../shared/answer-surfaces/blocks";
import { markdownToPlainText } from "../../shared/markdown-plain-text";
import type { NotificationSound } from "../../shared/types";
import { getDesktopIconImage } from "../branding";
import { createLogger } from "../utils/logger";

const log = createLogger("NativeNotificationCenter");

interface NativeNotificationInput {
  id: string;
  title: string;
  message: string;
  type?: string;
  taskId?: string;
  sound?: NotificationSound;
}

/**
 * Sound options for a native alert. "none" is silent everywhere; a named sound is a
 * macOS system sound, so other platforms play their own default instead.
 */
export function nativeSoundOptions(
  sound: NotificationSound | undefined,
  platform: NodeJS.Platform = process.platform,
): { silent: boolean; sound?: string } {
  if (sound === "none") return { silent: true };
  if (sound && sound !== "default" && platform === "darwin") return { silent: false, sound };
  return { silent: false };
}

/**
 * A hidden test copy of the app (see docs/live-checks.md) stays silent: once the local
 * Electron is signed, its alerts look like the person's own app talking to them. A check
 * that needs real ones sets COWORK_TEST_NATIVE_NOTIFICATIONS=1.
 */
export function nativeNotificationsMuted(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.COWORK_TEST_HIDE_MAIN_WINDOW === "1" && env.COWORK_TEST_NATIVE_NOTIFICATIONS !== "1";
}

export class NativeNotificationCenter {
  private static instance: NativeNotificationCenter | null = null;
  private activeNotifications = new Map<string, Notification>();
  private notificationOrder: string[] = [];
  private onClickCallback: ((notificationId: string, taskId?: string) => void) | null = null;

  static getInstance(): NativeNotificationCenter {
    if (!NativeNotificationCenter.instance) {
      NativeNotificationCenter.instance = new NativeNotificationCenter();
    }
    return NativeNotificationCenter.instance;
  }

  private constructor() {}

  setOnClick(callback: (notificationId: string, taskId?: string) => void): void {
    this.onClickCallback = callback;
  }

  show(notification: NativeNotificationInput): boolean {
    if (nativeNotificationsMuted() || !Notification.isSupported()) {
      return false;
    }

    try {
      // macOS already shows the app icon on the left; passing `icon` there adds a
      // duplicate content image on the right side of the banner.
      const icon = process.platform === "darwin" ? null : getDesktopIconImage();
      const nativeNotification = new Notification({
        // macOS keeps the id, so a notification can be withdrawn without its object.
        ...(process.platform === "darwin" ? { id: notification.id } : {}),
        // The system draws this text as it is, so markdown would show its markers.
        title: markdownToPlainText(notification.title) || notification.title,
        body: markdownToPlainText(toPlainAnswerText(notification.message)),
        ...(icon ? { icon } : {}),
        ...nativeSoundOptions(notification.sound),
        timeoutType: "default",
      });

      nativeNotification.on("click", () => {
        this.onClickCallback?.(notification.id, notification.taskId);
        this.release(notification.id);
      });
      // Do not release on "close": macOS fires it when the banner leaves the screen,
      // while the delivered item can still belong in Notification Center.
      // The system is the only place alerts are drawn, so a failed delivery is
      // logged and the alert stays in the in-app notification inbox.
      nativeNotification.on("failed", (_event, error) => {
        this.release(notification.id);
        console.warn("[Notifications] The system did not deliver the notification:", error);
      });

      // The same entry shown again replaces its earlier notification.
      this.activeNotifications.get(notification.id)?.close();
      this.release(notification.id);
      this.activeNotifications.set(notification.id, nativeNotification);
      this.notificationOrder.push(notification.id);
      this.pruneRetainedNotifications();
      nativeNotification.show();
      return true;
    } catch (error) {
      console.warn("[Notifications] Native notification failed:", error);
      this.release(notification.id);
      return false;
    }
  }

  /** Takes notifications off the screen and out of the system's notification list. */
  withdraw(ids: readonly string[]): void {
    if (ids.length === 0) return;
    try {
      for (const id of ids) {
        const shown = this.activeNotifications.get(id);
        this.release(id);
        shown?.close();
      }
      // A run that crashed left its notifications behind, and only macOS can still find them.
      if (process.platform === "darwin") Notification.remove([...ids]);
    } catch (error) {
      log.warn("Could not withdraw a notification:", error);
    }
  }

  private release(id: string): void {
    this.activeNotifications.delete(id);
    this.notificationOrder = this.notificationOrder.filter((other) => other !== id);
  }

  private pruneRetainedNotifications(): void {
    const maxRetainedNotifications = 100;
    while (this.notificationOrder.length > maxRetainedNotifications) {
      const oldestId = this.notificationOrder.shift();
      if (oldestId) {
        this.activeNotifications.delete(oldestId);
      }
    }
  }
}
