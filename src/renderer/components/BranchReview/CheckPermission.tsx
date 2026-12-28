import { lazy, Suspense, useState, useEffect } from "react";
import type { InputRequest } from "../../../shared/types";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
const PermissionCard = lazy(async () => ({
  default: (await import("../MainContent/StructuredInputPromptCard")).StructuredInputPromptCard,
}));
export function CheckPermission({ taskId }: { taskId: string }) {
  const [request, setRequest] = useState<InputRequest>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    async function read() {
      const requests = await window.electronAPI.listInputRequests({ taskId, status: "pending" });
      if (!live) return;
      setRequest(
        requests.find(
          (r) => r.taskId === taskId && r.questions.some((q) => q.id === "approval_decision"),
        ),
      );
    }
    const refresh = () =>
      void read().catch((e) => {
        if (live) setError(ipcErrorMessage(e));
      });
    refresh();
    const timer = window.setInterval(refresh, 800);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [taskId]);
  if (!request) return error ? <p role="alert">{error}</p> : null;
  return (
    <div className="br-permission">
      <Suspense fallback={<p>Loading permission…</p>}>
        <PermissionCard
          request={request}
          onDismiss={() =>
            void window.electronAPI
              .respondToInputRequest({ requestId: request.id, status: "dismissed" })
              .catch((e) => setError(ipcErrorMessage(e)))
          }
          onSubmit={(answers) =>
            void window.electronAPI
              .respondToInputRequest({ requestId: request.id, status: "submitted", answers })
              .catch((e) => setError(ipcErrorMessage(e)))
          }
        />
      </Suspense>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
