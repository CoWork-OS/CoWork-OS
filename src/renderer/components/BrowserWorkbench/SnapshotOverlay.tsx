import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";

type SnapshotNode = {
  ref: string;
  role: string;
  name: string;
  bounds?: { x: number; y: number; width: number; height: number };
};

type SnapshotOverlayProps = {
  taskId: string;
  sessionId: string;
  tabId: string;
  onCopyRef: (ref: string) => void;
};

type SnapshotStatus =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "stale"; reason: string }
  | { kind: "nodes"; count: number }
  | { kind: "unavailable" };

/**
 * Boxes for the nodes of the agent's latest browser_snapshot of this tab, with
 * their refs. It shows what the agent saw; it never takes a snapshot itself,
 * so the agent's refs stay valid.
 */
export function SnapshotOverlay({ taskId, sessionId, tabId, onCopyRef }: SnapshotOverlayProps) {
  const { language, t } = useTranslation();
  const [nodes, setNodes] = useState<SnapshotNode[]>([]);
  const [status, setStatus] = useState<SnapshotStatus>({ kind: "loading" });

  const load = useCallback(async () => {
    const getSnapshot = window.electronAPI.getBrowserWorkbenchSnapshot;
    if (!getSnapshot) return;
    try {
      const snapshot = await getSnapshot({ taskId, sessionId, tabId });
      if (!snapshot || !snapshot.snapshotId) {
        setNodes([]);
        setStatus({ kind: "empty" });
        return;
      }
      setNodes(snapshot.nodes || []);
      setStatus(
        snapshot.stale
          ? { kind: "stale", reason: snapshot.staleReason || "" }
          : { kind: "nodes", count: snapshot.nodes.length },
      );
    } catch {
      setStatus({ kind: "unavailable" });
    }
  }, [sessionId, tabId, taskId]);

  useEffect(() => {
    void load();
  }, [load]);

  const statusLabel =
    status.kind === "loading"
      ? t("browserWorkbench.snapshot.loading")
      : status.kind === "empty"
        ? t("browserWorkbench.snapshot.none")
        : status.kind === "stale"
          ? t("browserWorkbench.snapshot.stale", {
              reason: status.reason || t("browserWorkbench.snapshot.staleReasonFallback"),
            })
          : status.kind === "nodes"
            ? t("browserWorkbench.snapshot.nodes", { count: status.count })
            : t("browserWorkbench.snapshot.unavailable");

  return (
    <div className="browser-workbench-snapshot-overlay" lang={language}>
      {nodes.map((node) =>
        node.bounds ? (
          <button
            key={node.ref}
            type="button"
            className="browser-workbench-snapshot-box"
            style={{
              left: node.bounds.x,
              top: node.bounds.y,
              width: node.bounds.width,
              height: node.bounds.height,
            }}
            title={t("browserWorkbench.snapshot.nodeTitle", {
              role: node.role,
              name: node.name,
              ref: node.ref,
            })}
            onClick={() => onCopyRef(node.ref)}
          >
            <span>{node.ref.split(":").pop()}</span>
          </button>
        ) : null,
      )}
      <div className="browser-workbench-snapshot-status">
        <span>{statusLabel}</span>
        <button
          type="button"
          title={t("browserWorkbench.common.refresh")}
          onClick={() => void load()}
        >
          <RefreshCw size={12} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
