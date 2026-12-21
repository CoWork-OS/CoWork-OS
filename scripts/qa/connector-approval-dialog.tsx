import "../../src/renderer/components/right-panel.css";
import { createRoot } from "react-dom/client";
import { GenericApprovalDialog } from "../../src/renderer/components/GenericApprovalDialog";
import type { ApprovalRequest, ApprovalResponseAction } from "../../src/shared/types";
declare global {
  interface Window {
    fixture: {
      show: (callback: (approval: ApprovalRequest) => void) => void;
      answer: (action: ApprovalResponseAction, revision?: string) => void;
    };
  }
}
const root = createRoot(document.querySelector("main")!);
window.fixture.show((approval) =>
  root.render(
    <GenericApprovalDialog
      key={approval.id}
      approval={approval}
      onRespond={(action, revision) => {
        root.render(null);
        window.fixture.answer(action, revision);
      }}
    />,
  ),
);
