import { DocumentEditorModal } from "./DocumentEditorModal";
import { FileViewer } from "./FileViewer";
import type { ReactNode } from "react";

type DocumentAwareFileModalProps = {
  filePath: string;
  artifactId?: string;
  workspacePath?: string;
  /** Actions bound to the file which opened this viewer. */
  initialFileActions?: (showingOriginal: boolean) => ReactNode;
  onClose: () => void;
};

export function DocumentAwareFileModal(props: DocumentAwareFileModalProps) {
  const lowerPath = props.filePath.toLowerCase();
  if (lowerPath.endsWith(".pdf") || lowerPath.endsWith(".docx")) {
    return <DocumentEditorModal {...props} />;
  }
  return <FileViewer {...props} />;
}
