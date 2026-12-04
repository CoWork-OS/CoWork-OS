import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttentionItem } from "../../shared/attention";
import type { Task } from "../../shared/types";
import {
  BOT_PROFILE_DELETED_EVENT,
  BOT_PROFILE_UPDATED_EVENT,
} from "../components/BotProfileDialog";
import { hasHostMethod } from "../host/browser-capabilities";
import {
  EMPTY_IN_FLIGHT,
  buildInFlight,
  sameInFlight,
  type InFlightAgent,
  type InFlightModel,
} from "../utils/in-flight";

const NO_AGENTS: ReadonlyMap<string, InFlightAgent> = new Map();

/**
 * Agent names and icons by role id. Loaded once, then again when a bot profile changes;
 * the list never subscribes to task events for this.
 */
function useAgentDirectory(): {
  agents: ReadonlyMap<string, InFlightAgent>;
  reload: () => Promise<void>;
} {
  const [agents, setAgents] = useState<ReadonlyMap<string, InFlightAgent>>(NO_AGENTS);
  const load = useCallback(async () => {
    const api = window.electronAPI;
    if (!hasHostMethod("getAgentRoles") || typeof api?.getAgentRoles !== "function") return;
    try {
      // Inactive roles too: work they started keeps running under their name.
      const roles = await api.getAgentRoles(true);
      const next = new Map<string, InFlightAgent>();
      for (const role of Array.isArray(roles) ? roles : []) {
        if (!role?.id) continue;
        const name = (role.displayName || role.name || "").trim();
        if (!name) continue;
        next.set(role.id, { name, ...(role.icon ? { icon: role.icon } : {}) });
      }
      setAgents(next);
    } catch {
      // Keep the last names; sessions of unnamed agents show with the user's own meanwhile.
    }
  }, []);
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener(BOT_PROFILE_UPDATED_EVENT, reload);
    window.addEventListener(BOT_PROFILE_DELETED_EVENT, reload);
    return () => {
      window.removeEventListener(BOT_PROFILE_UPDATED_EVENT, reload);
      window.removeEventListener(BOT_PROFILE_DELETED_EVENT, reload);
    };
  }, [load]);
  return { agents, reload: load };
}

/**
 * The "In flight" list from data the app already holds: its task list and the shared queue.
 * Keeps one reference while nothing it draws changes, so memoized surfaces skip re-rendering.
 */
export function useInFlight(
  tasks: readonly Task[],
  attention: readonly AttentionItem[],
): InFlightModel {
  const { agents, reload } = useAgentDirectory();
  // A bot made elsewhere (a schedule, another window) can start work before this list has its
  // name. Reload the names once for each agent the list has not seen yet.
  const requested = useRef(new Set<string>());
  useEffect(() => {
    // Wait for the first load; it may already bring the names.
    if (agents === NO_AGENTS) return;
    let missing = false;
    for (const task of tasks) {
      const roleId = task.assignedAgentRoleId;
      if (!roleId || agents.has(roleId) || requested.current.has(roleId)) continue;
      requested.current.add(roleId);
      missing = true;
    }
    if (missing) void reload();
  }, [tasks, agents, reload]);
  const previous = useRef<InFlightModel>(EMPTY_IN_FLIGHT);
  return useMemo(() => {
    const next = buildInFlight({ tasks, attention, agents });
    if (!sameInFlight(previous.current, next)) previous.current = next;
    return previous.current;
  }, [tasks, attention, agents]);
}
