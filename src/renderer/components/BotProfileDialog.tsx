import { useEffect, useState } from "react";
import type { AgentRoleData } from "../../electron/preload";
import { getLanguage, type SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { normalizeBotDisplayName, normalizeBotProfileText } from "../utils/bot-profile";
import { botMascotIcon, resolveBotMascot } from "../../shared/bot-mascots";
import { normalizeBotDesktopNetwork, normalizeBotWorksOn } from "../../shared/bot-computer";
import { normalizeBotFileAccess } from "../../shared/bot-containment";
import { describeDesktopHostError } from "./BotFormDialog";
import { BotFormDialog, type BotFormValues } from "./BotFormDialog";
import { AgentRoleEditorDialog } from "./AgentRoleEditorDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { hasHostMethod, isBrowserHost } from "../host/browser-capabilities";
import { savableBotExamples } from "./BotExamplesField";
import type { BotExample, BotExampleDraft } from "../../shared/bot-examples";

export const BOT_PROFILE_UPDATED_EVENT = "cowork:bot-profile-updated";
export const BOT_PROFILE_DELETED_EVENT = "cowork:bot-profile-deleted";

export interface BotProfileDialogProps {
  botId: string;
  onClose: () => void;
  onSaved?: (role: AgentRoleData) => void | Promise<void>;
  onDeleted?: (botId: string) => void | Promise<void>;
}

/** How many facts the bot saved in its own memory (0 when unknown or the folder is off). */
async function botMemoryEntryCount(botId: string): Promise<number> {
  try {
    const report = await window.electronAPI?.getBotMemory?.({ botId });
    if (!report?.available || !report.path) return 0;
    return report.entries.length + report.expired.length;
  } catch {
    return 0;
  }
}

/** What Delete bot asks first. The bot's own memory is kept unless the user opts in. */
export function botDeleteConfirmation(
  name: string,
  savedFacts: number,
  language: SupportedLanguage = "en",
): { title: string; message: string; memoryLabel: string | null } {
  const facts =
    savedFacts === 1
      ? translate(language, "bots.profile.savedFact.one")
      : translate(language, "bots.profile.savedFact.many", { count: savedFacts });
  return {
    title: translate(language, "bots.profile.confirm.deleteTitle", { name }),
    message: translate(language, "bots.profile.confirm.deleteMessage"),
    memoryLabel:
      savedFacts > 0
        ? translate(language, "bots.profile.confirm.memoryLabel", { name, facts })
        : null,
  };
}

export function BotProfileDialog({ botId, onClose, onSaved, onDeleted }: BotProfileDialogProps) {
  const { t, language } = useTranslation();
  const [role, setRole] = useState<AgentRoleData | null>(null);
  const [values, setValues] = useState<BotFormValues>({
    displayName: "",
    description: "",
    systemPrompt: "",
    icon: "",
    providerType: "",
    modelKey: "",
    worksOn: "auto",
    desktopHost: "",
    desktopGroup: "",
    fileAccess: "own_folder",
    desktopNetwork: "internet",
  });
  const [examples, setExamples] = useState<BotExampleDraft[]>([]);
  /** False when the saved examples couldn't be read, so Save leaves them untouched. */
  const [examplesLoaded, setExamplesLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  /** The agent's full settings replace this form until they are saved or closed. */
  const [moreSettings, setMoreSettings] = useState(false);
  /** Delete bot is waiting on its confirmation dialog. */
  const [deleteRequest, setDeleteRequest] = useState<{ name: string; savedFacts: number } | null>(
    null,
  );
  const [dropMemory, setDropMemory] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const loaded = await window.electronAPI.getAgentRole(botId);
        if (cancelled) return;
        if (!loaded) throw new Error(translate(getLanguage(), "bots.profile.error.notFound"));
        setRole(loaded);
        setValues({
          displayName: loaded.displayName || "",
          description: loaded.description || "",
          systemPrompt: loaded.systemPrompt || "",
          // Edit the character the bot is drawn as, so saving keeps what it shows.
          icon: botMascotIcon(resolveBotMascot(loaded.icon)),
          providerType: loaded.modelKey ? loaded.providerType || "" : "",
          modelKey: loaded.modelKey || "",
          worksOn: normalizeBotWorksOn(loaded.worksOn),
          executionEnvironment: loaded.executionEnvironment,
          desktopHost: loaded.desktopHost || "",
          desktopGroup: loaded.desktopGroup || "",
          fileAccess: normalizeBotFileAccess(loaded.fileAccess),
          desktopNetwork: normalizeBotDesktopNetwork(loaded.desktopNetwork),
        });
        // Examples failing to load leaves the rest of the bot editable.
        let savedExamples: BotExample[] | null = null;
        try {
          savedExamples = (await window.electronAPI.getBotExamples?.(botId)) ?? null;
        } catch {
          savedExamples = null;
        }
        if (cancelled || !savedExamples) return;
        setExamplesLoaded(true);
        setExamples(
          savedExamples.map(({ id, title, text, note, sourceName }) => ({
            id,
            title,
            text,
            ...(note ? { note } : {}),
            ...(sourceName ? { sourceName } : {}),
          })),
        );
      } catch (cause) {
        if (!cancelled) {
          setLoadFailed(true);
          setError(
            cause instanceof Error
              ? cause.message
              : translate(getLanguage(), "bots.profile.error.loadFailed"),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [botId]);

  const save = async () => {
    if (!role) return;
    const displayName = normalizeBotDisplayName(values.displayName);
    if (!displayName) {
      setError(translate(getLanguage(), "bots.form.error.nameRequired"));
      return;
    }
    if (!window.electronAPI?.updateAgentRole) {
      setError(translate(getLanguage(), "bots.profile.error.editUnavailable"));
      return;
    }
    const desktopHostError = describeDesktopHostError(values, getLanguage());
    if (desktopHostError) {
      setError(desktopHostError);
      return;
    }
    if (values.providerType && !values.modelKey) {
      setError(translate(getLanguage(), "bots.form.error.modelRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await window.electronAPI.updateAgentRole({
        id: role.id,
        displayName,
        description: normalizeBotProfileText(values.description),
        systemPrompt: normalizeBotProfileText(values.systemPrompt),
        icon: values.icon,
        // "" clears both: the bot follows the default model again.
        providerType: values.modelKey ? values.providerType : "",
        modelKey: values.modelKey,
        worksOn: values.worksOn,
        executionEnvironment:
          values.worksOn === "own_desktop" ? values.executionEnvironment || null : null,
        desktopHost: values.worksOn === "own_desktop" ? values.desktopHost.trim() || null : null,
        desktopGroup:
          values.worksOn === "own_desktop"
            ? values.desktopGroup.trim().toLowerCase() || null
            : null,
        fileAccess: values.fileAccess,
        desktopNetwork: values.desktopNetwork,
      });
      if (!updated) throw new Error(translate(getLanguage(), "bots.profile.error.saveFailed"));
      if (examplesLoaded && window.electronAPI.saveBotExamples) {
        await window.electronAPI.saveBotExamples(role.id, savableBotExamples(examples));
      }
      await onSaved?.(updated);
      window.dispatchEvent(new CustomEvent(BOT_PROFILE_UPDATED_EVENT, { detail: updated }));
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : translate(getLanguage(), "bots.profile.error.saveFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const requestDelete = async () => {
    if (!role || role.isSystem || saving) return;
    if (!window.electronAPI?.deleteAgentRole) {
      setError(translate(getLanguage(), "bots.profile.error.deleteUnavailable"));
      return;
    }
    const name = values.displayName.trim() || translate(getLanguage(), "bots.profile.thisBot");
    // Its own memory (a file in the memory folder) is kept unless the user drops it too.
    const savedFacts = await botMemoryEntryCount(role.id);
    setDropMemory(false);
    setDeleteRequest({ name, savedFacts });
  };

  const deleteBot = async () => {
    const request = deleteRequest;
    setDeleteRequest(null);
    if (!role || role.isSystem || saving || !request) return;
    const removeMemory = request.savedFacts > 0 && dropMemory;

    setSaving(true);
    setError(null);
    try {
      const deleted = await window.electronAPI.deleteAgentRole(role.id);
      if (!deleted) throw new Error(translate(getLanguage(), "bots.profile.error.deleteFailed"));
      if (removeMemory) {
        const removed = await window.electronAPI.deleteBotMemory?.({ botId: role.id });
        if (removed && !removed.ok) {
          throw new Error(
            translate(getLanguage(), "bots.profile.error.memoryDeleteFailed", {
              error: removed.error ?? "",
            }),
          );
        }
      }
      await onDeleted?.(role.id);
      window.dispatchEvent(new CustomEvent(BOT_PROFILE_DELETED_EVENT, { detail: role.id }));
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : translate(getLanguage(), "bots.profile.error.deleteFailed"),
      );
    } finally {
      setSaving(false);
    }
  };

  if (moreSettings) {
    return (
      <AgentRoleEditorDialog
        roleId={botId}
        onClose={onClose}
        onSaved={async (updated) => {
          await onSaved?.(updated);
          window.dispatchEvent(new CustomEvent(BOT_PROFILE_UPDATED_EVENT, { detail: updated }));
        }}
      />
    );
  }

  const confirmation = deleteRequest
    ? botDeleteConfirmation(deleteRequest.name, deleteRequest.savedFacts, language)
    : null;

  return (
    <>
      <BotFormDialog
        title={t("bots.common.editBot")}
        subtitle={t("bots.profile.subtitle")}
        values={values}
        onChange={setValues}
        onSubmit={() => void save()}
        onClose={onClose}
        submitLabel={t("bots.common.save")}
        busyLabel={t("bots.common.saving")}
        loading={loading}
        unavailable={loadFailed}
        busy={saving}
        error={error}
        onDelete={
          role && !role.isSystem && hasHostMethod("deleteAgentRole")
            ? () => void requestDelete()
            : undefined
        }
        // The full settings hold fields a browser session cannot change.
        onMoreSettings={isBrowserHost() ? undefined : () => setMoreSettings(true)}
        examples={examples}
        onExamplesChange={examplesLoaded ? setExamples : undefined}
      />
      {confirmation ? (
        <ConfirmDialog
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={t("bots.common.deleteBot")}
          danger
          onConfirm={() => void deleteBot()}
          onCancel={() => setDeleteRequest(null)}
        >
          {confirmation.memoryLabel ? (
            <label>
              <input
                type="checkbox"
                checked={dropMemory}
                onChange={(event) => setDropMemory(event.target.checked)}
              />
              <span>{confirmation.memoryLabel}</span>
            </label>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
