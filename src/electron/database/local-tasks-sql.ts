import { LOCAL_MANAGED_DEVICE_NODE_ID } from "../../shared/types";

/**
 * The tasks table also holds the sessions of paired computers, so the sidebar can list them
 * (control-plane/remote-session-sync.ts). They run on that computer: work that starts, resumes,
 * counts or reports this computer's own sessions leaves them out with this condition.
 */
export function localTasksSql(alias = ""): string {
  const column = `${alias}target_node_id`;
  return `(${column} IS NULL OR ${column} = '${LOCAL_MANAGED_DEVICE_NODE_ID}')`;
}
