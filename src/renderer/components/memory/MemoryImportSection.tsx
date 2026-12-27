import { useState } from "react";
import { hasHostMethod } from "../../host/browser-capabilities";
import { useTranslation } from "../../i18n/useTranslation";
import { ChatGPTImportWizard } from "../ChatGPTImportWizard";
import { PromptMemoryImportWizard } from "../PromptMemoryImportWizard";
import type { MemoryRepoController } from "./MemoryRepoCard";
import { SettingsFeedback } from "./SettingsRow";

export interface MemoryImportButtonsProps {
  /** Memory is in use in this workspace (imports go into it). */
  memoryInUse: boolean;
  canImportChatGPT: boolean;
  /** "Folder of notes" exists (desktop: a native folder picker in main). */
  canImportFolder: boolean;
  /** The memory folder can take notes now. */
  folderReady: boolean;
  /** A memory folder action runs (this import or another). */
  folderBusy: boolean;
  importingFolder: boolean;
  chatGPTOpen: boolean;
  onFromAssistant: () => void;
  onChatGPT: () => void;
  onFolder: () => void;
}

/** The row of import buttons (secondary, one per source). */
export function MemoryImportButtons(props: MemoryImportButtonsProps) {
  const { t } = useTranslation();
  const memoryOff = t("settings.memory.import.memoryOff");
  return (
    <div
      className="memory-settings-button-row"
      role="group"
      aria-label={t("settings.memory.import.groupAria")}
    >
      <button
        type="button"
        className="settings-button"
        disabled={!props.memoryInUse}
        title={!props.memoryInUse ? memoryOff : t("settings.memory.import.fromAssistantTitle")}
        onClick={props.onFromAssistant}
      >
        {t("settings.memory.import.fromAssistant")}
      </button>
      <button
        type="button"
        className="settings-button"
        aria-expanded={props.chatGPTOpen}
        aria-controls="memory-import-chatgpt"
        disabled={!props.memoryInUse || !props.canImportChatGPT}
        title={
          !props.canImportChatGPT
            ? t("settings.memory.import.chatgptUnavailableTitle")
            : !props.memoryInUse
              ? memoryOff
              : t("settings.memory.import.chatgptTitle")
        }
        onClick={props.onChatGPT}
      >
        {t("settings.memory.import.chatgptExport")}
      </button>
      {props.canImportFolder && (
        <button
          type="button"
          className="settings-button"
          disabled={!props.folderReady || props.folderBusy}
          title={
            props.folderReady
              ? t("settings.memory.import.folderTitleReady")
              : t("settings.memory.import.folderTitleOff")
          }
          onClick={props.onFolder}
        >
          {props.importingFolder
            ? t("settings.memory.import.importing")
            : t("settings.memory.import.folderOfNotes")}
        </button>
      )}
    </div>
  );
}

/**
 * Import: text from another assistant (a prompt the user runs there, then pastes back),
 * a ChatGPT export (opened right under the buttons) and a folder of notes (into the
 * memory folder inbox). Results show here; the imported memories are listed in Sources.
 */
export function MemoryImportSection({
  workspaceId,
  memoryInUse,
  repo,
}: {
  workspaceId: string;
  memoryInUse: boolean;
  /** The memory folder, where the host has it. */
  repo: MemoryRepoController | null;
}) {
  const { t } = useTranslation();
  const [panel, setPanel] = useState<"assistant" | "chatgpt" | null>(null);
  const [notice, setNotice] = useState<{ tone: "success"; text: string } | null>(null);
  const imported = () =>
    setNotice({
      tone: "success",
      text: t("settings.memory.import.finished"),
    });
  const canImportFolder = Boolean(repo?.canImport) && hasHostMethod("importMemoryRepoFolder");

  return (
    <>
      <p className="settings-form-hint">{t("settings.memory.import.hint")}</p>
      <MemoryImportButtons
        memoryInUse={memoryInUse}
        canImportChatGPT={hasHostMethod("importChatGPT")}
        canImportFolder={canImportFolder}
        folderReady={Boolean(repo?.ready) && repo?.status?.writable !== false}
        folderBusy={Boolean(repo?.busy)}
        importingFolder={repo?.busy === "import"}
        chatGPTOpen={panel === "chatgpt"}
        onFromAssistant={() => {
          setNotice(null);
          setPanel("assistant");
        }}
        onChatGPT={() => {
          setNotice(null);
          setPanel((current) => (current === "chatgpt" ? null : "chatgpt"));
        }}
        onFolder={() => {
          setNotice(null);
          repo?.importFolder();
        }}
      />
      {panel === "chatgpt" && (
        <div id="memory-import-chatgpt" className="memory-settings-panel">
          <ChatGPTImportWizard
            workspaceId={workspaceId}
            onClose={() => setPanel(null)}
            onImportComplete={imported}
          />
        </div>
      )}
      {panel === "assistant" && (
        <PromptMemoryImportWizard
          workspaceId={workspaceId}
          onClose={() => setPanel(null)}
          onImportComplete={imported}
        />
      )}
      <SettingsFeedback message={notice} />
      {canImportFolder && <SettingsFeedback message={repo?.importMessage ?? null} />}
    </>
  );
}
