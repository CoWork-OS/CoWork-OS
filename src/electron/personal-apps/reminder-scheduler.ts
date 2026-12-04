import { powerMonitor } from "electron";
import type Database from "better-sqlite3";
import type { Workspace } from "../../shared/types";
import { serviceStatements } from "../database/service-statements";
import type { NotificationService } from "../notifications/service";
import { withEffectiveAccessProfile } from "../security/effective-workspace";

export function startPersonalAppReminders(
  db: Database.Database,
  lookupWorkspace: (id: string) => Promise<Workspace | null | undefined>,
  notifications: NotificationService,
): () => void {
  const sql = serviceStatements(db);
  let stopped = false;
  let running = false;
  async function check() {
    if (stopped || running) return;
    running = true;
    try {
      const now = Date.now();
      let afterTime = 0;
      let afterId = "";
      while (!stopped) {
        const batch = await sql.unit("personalApp_dueReminders", [now, afterTime, afterId]);
        if (!batch.length) break;
        for (const reminder of batch) {
          if (stopped) break;
          afterTime = reminder.dueAt;
          afterId = reminder.id;
          try {
            const workspace = await lookupWorkspace(reminder.workspaceId);
            if (
              !workspace ||
              workspace.isTemp ||
              !workspace.permissions.read ||
              workspace.permissions.accessProfileUnavailable ||
              stopped
            )
              continue;
            const effective = withEffectiveAccessProfile(workspace).permissions;
            if (!effective.read || effective.accessProfileUnavailable) continue;
            const notification = await sql.unit("personalApp_deliverReminder", [
              reminder,
              Date.now(),
            ]);
            if (notification && !stopped)
              await notifications.publishCommittedNotification(notification);
          } catch (error) {
            console.warn("[Personal Apps] Reminder delivery failed:", error);
          }
        }
      }
    } catch (error) {
      console.warn("[Personal Apps] Could not check reminders:", error);
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void check(), 5_000).unref();
  powerMonitor.on("resume", check);
  void check();
  return () => {
    stopped = true;
    clearInterval(timer);
    powerMonitor.removeListener("resume", check);
  };
}
