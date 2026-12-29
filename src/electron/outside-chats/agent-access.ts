/** Whether a session may run an added agent, before there is a session to ask it for. */
import { allowsConnectedAgent } from "../../shared/connected-agents";
import {
  DEFAULT_WORKSPACE_PERMISSIONS,
  type AgentConfig,
  type Workspace,
} from "../../shared/types";
import { loadPolicies } from "../admin/policies";
import { assertAcpxExecutionAuthority } from "../agent/AcpxRuntimeRunner";
import {
  applyAccessProfileToWorkspace,
  applyDefaultAccessProfile,
  resolveEffectiveAccessProfile,
} from "../security/access-profile-resolver";
import { PermissionSettingsManager } from "../security/permission-settings-manager";

function accessOf(config: AgentConfig, workspace?: Workspace) {
  const settings = PermissionSettingsManager.loadSettings();
  return resolveEffectiveAccessProfile({
    task: { agentConfig: applyDefaultAccessProfile(config, settings) },
    workspace,
    settings,
    adminPolicies: loadPolicies(),
  });
}

/** Whether new sessions have it without the person choosing it. */
export const startsWithFullAccess = (): boolean => allowsConnectedAgent(accessOf({}).definition);

/** What every turn of the agent is checked for. `folder` is a path while it is no project yet. */
export function assertAgentAccess(
  folder: Workspace | string,
  config: AgentConfig,
  name: string,
): void {
  const workspace: Workspace =
    typeof folder === "string"
      ? {
          id: "",
          name: "",
          path: folder,
          createdAt: 0,
          lastUsedAt: 0,
          permissions: { ...DEFAULT_WORKSPACE_PERMISSIONS },
        }
      : folder;
  const { permissions } = applyAccessProfileToWorkspace(workspace, accessOf(config, workspace));
  try {
    assertAcpxExecutionAuthority(permissions, loadPolicies().runtime);
  } catch {
    throw new Error(`${name} works only with Full access without limits, which isn't on here.`);
  }
}
