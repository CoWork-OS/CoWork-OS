import { useEffect, useState } from "react";
import type { TaskComputerCapacity } from "../../shared/bot-computer";
import { hasHostMethod, isBrowserHost } from "../host/browser-capabilities";

/** The server's room for computers of their own. Null in the desktop app, and until it answers. */
export function useTaskComputerCapacity(wanted: boolean): TaskComputerCapacity | null {
  const [capacity, setCapacity] = useState<TaskComputerCapacity | null>(null);
  useEffect(() => {
    if (!wanted || !isBrowserHost() || !hasHostMethod("getTaskComputerCapacity")) return;
    let current = true;
    window.electronAPI
      ?.getTaskComputerCapacity?.()
      .then((next) => {
        if (current) setCapacity(next);
      })
      .catch(() => {
        // Unknown room is no reason to stop anyone: starting the computer says what is wrong.
      });
    return () => {
      current = false;
    };
  }, [wanted]);
  return wanted ? capacity : null;
}

export function describeTaskComputerCapacity(capacity: TaskComputerCapacity): string {
  if (!capacity.available) return capacity.reason ?? "This server cannot run Linux computers.";
  const limit =
    capacity.limit === 1
      ? "One can run at a time on this server."
      : `Up to ${capacity.limit} can run at once on this server.`;
  if (capacity.running === 0) return limit;
  return `${limit} ${capacity.running} ${capacity.running === 1 ? "is" : "are"} running now.`;
}
