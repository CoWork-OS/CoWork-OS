import { memo, useState, type ComponentType, type ReactNode } from "react";
import {
  ChevronRight,
  FileText,
  FolderOpen,
  Plug,
  Sparkles,
  Wrench,
  type LucideProps,
} from "lucide-react";
import type { Workspace } from "../../shared/types";
import type { WorkspaceScope } from "../../shared/workspace-scope";
import { resolveConnectorLucideIcon } from "../utils/connector-icon";
import { recordRendererRender } from "../utils/renderer-perf";
import { showInFileManagerLabel } from "../utils/file-manager-label";
import type { ToolUsage } from "../utils/task-event-derived";
import { toolDisplayName } from "../utils/timeline-tool-labels";
import { ClickableFilePath } from "./RightPanelFileLink";
import { RightPanelSectionHeader } from "./RightPanelSectionHeader";

function openConnectorSettings(): void {
  window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "connectors" } }));
}

/** The opened list names the newest files; the count covers all of them. */
const MAX_LISTED_FILES = 20;

/** One line of the section: what it is, a short value, and its details when opened. */
function ContextRow({
  icon: Icon,
  label,
  value,
  children,
}: {
  icon: ComponentType<LucideProps>;
  label: string;
  value: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="context-group">
      <button
        type="button"
        className="context-row"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon className="context-row-icon" size={15} strokeWidth={1.75} aria-hidden="true" />
        <span className="context-row-label">{label}</span>
        <span className="context-row-value" title={value}>
          {value}
        </span>
        <ChevronRight
          className="context-row-chevron"
          size={14}
          strokeWidth={2}
          aria-hidden="true"
        />
      </button>
      {open ? <div className="context-details">{children}</div> : null}
    </div>
  );
}

function getScopeSignature(scope: WorkspaceScope): string {
  return [
    scope.connectors
      .map((c) => `${c.id}:${c.name}:${c.icon}:${c.used ? 1 : 0}:${c.off ? 1 : 0}`)
      .join("|"),
    scope.usedSkills.join("|"),
    String(scope.otherSkillCount),
  ].join("::");
}

function getToolUsageSignature(toolUsage: ToolUsage[]): string {
  return toolUsage.map((tool) => `${tool.name}:${tool.count}:${tool.lastUsed}`).join("|");
}

interface RightPanelContextSectionProps {
  visible: boolean;
  expanded: boolean;
  scope: WorkspaceScope;
  toolUsage: ToolUsage[];
  referencedFiles: string[];
  workspace: Workspace | null;
  contextTitleText: string;
  toggleSection: () => void;
  onOpenFile: (path: string) => void;
  /** Turns a connector off or back on for this conversation; absent where unsupported. */
  onToggleConnector?: (connectorId: string) => void;
  savingConnector: boolean;
  connectorSaveFailed: boolean;
  rendererPerfLoggingEnabled: boolean;
}

/**
 * What this conversation works with: its folder, the connectors it may call, the skills it may
 * apply, and the tools and files it has used. One line each; the details open in place.
 */
export const RightPanelContextSection = memo(
  function RightPanelContextSection({
    visible,
    expanded,
    scope,
    toolUsage,
    referencedFiles,
    workspace,
    contextTitleText,
    toggleSection,
    onOpenFile,
    onToggleConnector,
    savingConnector,
    connectorSaveFailed,
    rendererPerfLoggingEnabled,
  }: RightPanelContextSectionProps) {
    const folder = workspace?.path && !workspace.isTemp ? workspace : null;
    const { connectors, usedSkills, otherSkillCount } = scope;
    const hasSkills = usedSkills.length > 0 || otherSkillCount > 0;
    const hasContent =
      Boolean(folder) ||
      connectors.length > 0 ||
      hasSkills ||
      toolUsage.length > 0 ||
      referencedFiles.length > 0;
    if (!visible || !hasContent) return null;
    recordRendererRender("RightPanel.section", "context", rendererPerfLoggingEnabled);
    const onCount = connectors.filter((connector) => !connector.off).length;
    const toolCallCount = toolUsage.reduce((sum, tool) => sum + tool.count, 0);
    return (
      <div className="right-panel-section cli-section context-section">
        <RightPanelSectionHeader
          title="Context"
          terminalTitle={contextTitleText}
          expanded={expanded}
          onToggle={toggleSection}
        />
        {expanded && (
          <div className="cli-section-content">
            {folder && (
              <button
                type="button"
                className="context-row context-folder"
                title={`${folder.path}\n\n${showInFileManagerLabel()}`}
                onClick={() => void window.electronAPI?.showInFinder?.(folder.path, folder.path)}
              >
                <FolderOpen
                  className="context-row-icon"
                  size={15}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span className="context-row-label">{folder.name}</span>
              </button>
            )}
            {connectors.length > 0 && (
              <ContextRow
                icon={Plug}
                label="Connectors"
                value={
                  onCount === connectors.length
                    ? `${onCount} on`
                    : `${onCount} of ${connectors.length} on`
                }
              >
                {savingConnector ? (
                  <div className="context-note" role="status">
                    Saving connector change…
                  </div>
                ) : connectorSaveFailed ? (
                  <div className="context-note is-error" role="status">
                    Could not save the connector change.
                  </div>
                ) : null}
                {connectors.map((connector) => {
                  const ConnectorIcon = resolveConnectorLucideIcon(connector.name, connector.icon);
                  return (
                    <div
                      key={connector.id}
                      className={`context-detail context-connector${connector.off ? " is-off" : ""}`}
                    >
                      <ConnectorIcon size={14} strokeWidth={1.75} aria-hidden="true" />
                      <button
                        type="button"
                        className="context-detail-name"
                        title={`Open ${connector.name} in Connectors settings`}
                        onClick={openConnectorSettings}
                      >
                        {connector.name}
                      </button>
                      {connector.used && <span className="context-detail-value">Used</span>}
                      {onToggleConnector && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={!connector.off}
                          aria-disabled={savingConnector}
                          aria-label={`${connector.name} in this conversation`}
                          title={
                            connector.off
                              ? `Turn ${connector.name} back on for this conversation`
                              : `Turn ${connector.name} off for this conversation`
                          }
                          className="workspace-scope-switch"
                          onClick={() => onToggleConnector(connector.id)}
                        >
                          <span className="workspace-scope-switch-knob" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </ContextRow>
            )}
            {hasSkills && (
              <ContextRow
                icon={Sparkles}
                label="Skills"
                value={
                  usedSkills.length === 1
                    ? usedSkills[0]
                    : usedSkills.length > 1
                      ? `${usedSkills.length} used`
                      : `${otherSkillCount} available`
                }
              >
                {usedSkills.map((skill) => (
                  <div key={skill} className="context-detail">
                    <span className="context-detail-name">{skill}</span>
                    <span className="context-detail-value">Used</span>
                  </div>
                ))}
                {otherSkillCount > 0 && (
                  <div className="context-note">
                    {usedSkills.length > 0
                      ? `${otherSkillCount} more available`
                      : "None used yet. The agent picks one when it fits."}
                  </div>
                )}
              </ContextRow>
            )}
            {toolUsage.length > 0 && (
              <ContextRow
                icon={Wrench}
                label="Tools used"
                value={`${toolCallCount} ${toolCallCount === 1 ? "call" : "calls"}`}
              >
                {toolUsage.map((tool) => (
                  <div key={tool.name} className="context-detail" title={tool.name}>
                    <span className="context-detail-name">{toolDisplayName(tool.name)}</span>
                    <span className="context-detail-value">{tool.count}</span>
                  </div>
                ))}
              </ContextRow>
            )}
            {referencedFiles.length > 0 && (
              <ContextRow icon={FileText} label="Files read" value={String(referencedFiles.length)}>
                {referencedFiles.slice(0, MAX_LISTED_FILES).map((file) => (
                  <div key={file} className="context-detail">
                    <ClickableFilePath
                      path={file}
                      workspacePath={workspace?.path}
                      className="context-detail-name"
                      onOpenViewer={onOpenFile}
                    />
                  </div>
                ))}
                {referencedFiles.length > MAX_LISTED_FILES && (
                  <div className="context-detail">
                    {referencedFiles.length - MAX_LISTED_FILES} earlier{" "}
                    {referencedFiles.length - MAX_LISTED_FILES === 1 ? "file" : "files"}
                  </div>
                )}
              </ContextRow>
            )}
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.visible === next.visible &&
    prev.expanded === next.expanded &&
    prev.workspace?.path === next.workspace?.path &&
    prev.workspace?.name === next.workspace?.name &&
    prev.workspace?.isTemp === next.workspace?.isTemp &&
    prev.contextTitleText === next.contextTitleText &&
    getScopeSignature(prev.scope) === getScopeSignature(next.scope) &&
    getToolUsageSignature(prev.toolUsage) === getToolUsageSignature(next.toolUsage) &&
    prev.referencedFiles.join("|") === next.referencedFiles.join("|") &&
    prev.onToggleConnector === next.onToggleConnector &&
    prev.savingConnector === next.savingConnector &&
    prev.connectorSaveFailed === next.connectorSaveFailed &&
    prev.rendererPerfLoggingEnabled === next.rendererPerfLoggingEnabled,
);
