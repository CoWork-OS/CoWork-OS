/** Whether a session may run an added agent, before there is a session to ask it for. */
import {
  connectedAgentAccessFor,
  getConnectedAgentRuntime,
  type ConnectedAgentKind,
} from "../../shared/connected-agents";
import {
  DEFAULT_WORKSPACE_PERMISSIONS,
  type AgentConfig,
  type Workspace,
} from "../../shared/types";
import { loadPolicies } from "../admin/policies";
import { resolveConnectedAgentAccess } from "../agent/connected-agents/access";
import { ConnectedAgentsStore } from "../agent/connected-agents/settings";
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

/** Whether new sessions have an access this program works with, without the person choosing it. */
export const startsWithAccessFor = (program: ConnectedAgentKind): boolean =>
  connectedAgentAccessFor(accessOf({}).definition, program) !== null;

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
  const agentId = getConnectedAgentRuntime(config)?.agentId ?? "";
  const program = ConnectedAgentsStore.get(agentId)?.program ?? "registry";
  resolveConnectedAgentAccess({ name, program }, permissions, loadPolicies().runtime);
}
