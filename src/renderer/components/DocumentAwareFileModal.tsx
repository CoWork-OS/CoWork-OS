import { DocumentEditorModal } from "./DocumentEditorModal";
import { FileViewer } from "./FileViewer";
import { useContext, type ReactNode } from "react";
import { ModalDialog } from "./ModalDialog";
import {
  TaskFilePrefixContext,
  taskFilePath,
  UNAVAILABLE_TASK_FILE,
} from "../utils/task-file-path";

type DocumentAwareFileModalProps = {
  filePath: string;
  artifactId?: string;
  workspacePath?: string;
  /** Actions bound to the file which opened this viewer. */
  initialFileActions?: (showingOriginal: boolean) => ReactNode;
  /** Images opened as a set, in order; the viewer steps through them with `onNavigate`. */
  galleryPaths?: string[];
  onNavigate?: (path: string) => void;
  onClose: () => void;
};

export function DocumentAwareFileModal(props: DocumentAwareFileModalProps) {
  const taskPrefix = useContext(TaskFilePrefixContext);
  const prefix = props.artifactId ? "" : taskPrefix;
  const filePath = taskFilePath(prefix, props.workspacePath, props.filePath);
  if (!filePath) {
    return (
      <ModalDialog className="modal-overlay" aria-label="File unavailable" onClose={props.onClose}>
        <div className="modal-content">
          <p role="alert">{UNAVAILABLE_TASK_FILE}</p>
          <button type="button" onClick={props.onClose}>
            Close
          </button>
        </div>
      </ModalDialog>
    );
  }
  const lowerPath = filePath.toLowerCase();
  if (lowerPath.endsWith(".pdf") || lowerPath.endsWith(".docx")) {
    return <DocumentEditorModal {...props} filePath={filePath} />;
  }
  const galleryPaths = prefix
    ? props.galleryPaths
        ?.map((path) => taskFilePath(prefix, props.workspacePath, path))
        .filter((path): path is string => path !== null)
    : props.galleryPaths;
  return <FileViewer {...props} filePath={filePath} galleryPaths={galleryPaths} />;
}
