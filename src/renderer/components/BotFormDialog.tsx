import type { ExecutionEnvironmentSelection } from "../../shared/execution-environment";
import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, LoaderCircle, X } from "lucide-react";
import { resolveBotMascot } from "../../shared/bot-mascots";
import {
  BOT_PROFILE_DESCRIPTION_MAX_LENGTH,
  BOT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
} from "../utils/bot-profile";
import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { BotMascot } from "./bot-mascot/BotMascot";
import { BotIconPicker } from "./bot-mascot/BotIconPicker";
import { BotModelField } from "./BotModelField";
import { BotExamplesField } from "./BotExamplesField";
import type { BotExampleDraft } from "../../shared/bot-examples";
import {
  describeTaskComputerCapacity,
  useTaskComputerCapacity,
} from "../hooks/useTaskComputerCapacity";
import {
  BOT_DESKTOP_NETWORK_OPTIONS,
  BOT_WORKS_ON_OPTIONS,
  isValidDesktopGroup,
  isValidDesktopHost,
  type BotDesktopNetwork,
  type BotWorksOn,
} from "../../shared/bot-computer";
import { BOT_FILE_ACCESS_OPTIONS, type BotFileAccess } from "../../shared/bot-containment";
import "./bot-form.css";

const WORKS_ON_LABEL_KEYS: Record<BotWorksOn, CatalogStringKey> = {
  auto: "bots.options.worksOn.auto.label",
  this_computer: "bots.options.worksOn.this_computer.label",
  own_desktop: "bots.options.worksOn.own_desktop.label",
  browser: "bots.options.worksOn.browser.label",
  off: "bots.options.worksOn.off.label",
};

const WORKS_ON_DESCRIPTION_KEYS: Record<BotWorksOn, CatalogStringKey> = {
  auto: "bots.options.worksOn.auto.description",
  this_computer: "bots.options.worksOn.this_computer.description",
  own_desktop: "bots.options.worksOn.own_desktop.description",
  browser: "bots.options.worksOn.browser.description",
  off: "bots.options.worksOn.off.description",
};

const DESKTOP_NETWORK_LABEL_KEYS: Record<BotDesktopNetwork, CatalogStringKey> = {
  internet: "bots.options.desktopNetwork.internet.label",
  off: "bots.options.desktopNetwork.off.label",
};

const DESKTOP_NETWORK_DESCRIPTION_KEYS: Record<BotDesktopNetwork, CatalogStringKey> = {
  internet: "bots.options.desktopNetwork.internet.description",
  off: "bots.options.desktopNetwork.off.description",
};

const FILE_ACCESS_LABEL_KEYS: Record<BotFileAccess, CatalogStringKey> = {
  own_folder: "bots.options.fileAccess.own_folder.label",
  workspace: "bots.options.fileAccess.workspace.label",
};

const FILE_ACCESS_DESCRIPTION_KEYS: Record<BotFileAccess, CatalogStringKey> = {
  own_folder: "bots.options.fileAccess.own_folder.description",
  workspace: "bots.options.fileAccess.workspace.description",
};

export interface BotFormValues {
  displayName: string;
  description: string;
  systemPrompt: string;
  /** `mascot:<id>`; older icon values show as the character they map to. */
  icon: string;
  /** The bot's own model: provider and model key, both "" to follow the default model. */
  providerType: string;
  modelKey: string;
  /** Where the bot works: which computer its tasks may drive. */
  worksOn: BotWorksOn;
  executionEnvironment?: ExecutionEnvironmentSelection;
  /** For its own desktop: an SSH host to run it on; empty means this computer. */
  desktopHost: string;
  /** For its own desktop: a shared desktop's name; empty means a desktop of its own. */
  desktopGroup: string;
  /** Which files runs nobody started by hand work on. */
  fileAccess: BotFileAccess;
  /** For its own desktop: what it may reach on the network. */
  desktopNetwork: BotDesktopNetwork;
}

/** Why the Runs on value can't be saved, or null when it can. */
export function describeDesktopHostError(
  values: BotFormValues,
  language: SupportedLanguage = "en",
): string | null {
  if (values.worksOn !== "own_desktop") return null;
  if (values.executionEnvironment?.backend === "cua") {
    if (values.desktopNetwork === "off")
      return translate(language, "bots.form.desktopHostError.cua");
    return null;
  }
  const host = values.desktopHost.trim();
  if (host && !isValidDesktopHost(host)) {
    return translate(language, "bots.form.desktopHostError.host");
  }
  const group = values.desktopGroup.trim().toLowerCase();
  if (group && !isValidDesktopGroup(group)) {
    return translate(language, "bots.form.desktopHostError.group");
  }
  return null;
}

export interface BotFormDialogProps {
  title: string;
  subtitle: string;
  values: BotFormValues;
  onChange: (values: BotFormValues) => void;
  onSubmit: () => void;
  onClose: () => void;
  submitLabel: string;
  busyLabel: string;
  submitIcon?: ReactNode;
  /** Shown left of the actions, e.g. when changes take effect. */
  footnote?: string;
  loading?: boolean;
  /** The bot could not be loaded: show only the error, with nothing to edit or save. */
  unavailable?: boolean;
  busy?: boolean;
  error?: string | null;
  /** Offers Delete bot at the start of the action bar. */
  onDelete?: () => void;
  /** Offers More settings: the agent's full settings (seniority, capabilities, tools, model). */
  onMoreSettings?: () => void;
  /** Finished work the bot should match; the section shows only with `onExamplesChange`. */
  examples?: BotExampleDraft[];
  onExamplesChange?: (examples: BotExampleDraft[]) => void;
}

/** The create and edit dialog for a bot: its character, name, purpose and instructions. */
export function BotFormDialog({
  title,
  subtitle,
  values,
  onChange,
  onSubmit,
  onClose,
  submitLabel,
  busyLabel,
  submitIcon,
  footnote,
  loading = false,
  unavailable = false,
  busy = false,
  error = null,
  onDelete,
  onMoreSettings,
  examples,
  onExamplesChange,
}: BotFormDialogProps) {
  const { t, language } = useTranslation();
  const dialogRef = useRef<HTMLFormElement>(null);
  const capacity = useTaskComputerCapacity(
    values.worksOn === "own_desktop" && values.executionEnvironment?.backend !== "cua",
  );
  const requestClose = () => {
    if (!busy) onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // Return focus to whatever opened the dialog.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => opener?.focus();
  }, []);

  // Focus the name field once loaded.
  useEffect(() => {
    if (loading) return;
    dialogRef.current?.querySelector<HTMLInputElement>(".bot-form-name")?.focus();
  }, [loading]);

  // Close on Escape and keep Tab inside the dialog, including while it loads.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          "button, input, textarea, select, [tabindex]:not([tabindex='-1'])",
        ),
      ).filter((element) => !element.hasAttribute("disabled"));
    // Until the fields load, hold focus inside the dialog rather than on the page behind it.
    if (!dialog.contains(document.activeElement)) {
      dialog.querySelector<HTMLElement>(".bot-form-icon-button")?.focus();
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // A dialog opened on top of this one (the delete confirmation) handles its own keys.
      const target = event.target;
      if (target instanceof Node && target !== document.body && !dialog.contains(target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        requestCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const elements = focusable();
      if (!elements.length) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && !loading && !unavailable) onSubmit();
  };
  const set = (patch: Partial<BotFormValues>) => onChange({ ...values, ...patch });

  return createPortal(
    <div className="bot-form-backdrop" role="presentation" onMouseDown={requestClose}>
      <form
        ref={dialogRef}
        className="bot-form-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bot-form-title"
        lang={language}
        onSubmit={submit}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="bot-form-header">
          <BotMascot mascot={resolveBotMascot(values.icon)} size={52} expression="happy" />
          <div className="bot-form-heading">
            <h2 id="bot-form-title">{title}</h2>
            <p>{subtitle}</p>
          </div>
          <button
            type="button"
            className="bot-form-icon-button"
            onClick={requestClose}
            disabled={busy}
            aria-label={t("bots.common.close")}
          >
            <X size={16} />
          </button>
        </header>

        <div className="bot-form-content">
          {loading ? (
            <div className="bot-form-state" aria-busy="true">
              <LoaderCircle className="spinning" size={18} />
              {t("bots.form.loading")}
            </div>
          ) : unavailable ? null : (
            <>
              <div className="bot-form-field">
                <span id="bot-form-character-label">{t("bots.form.character")}</span>
                <BotIconPicker
                  value={values.icon}
                  onChange={(icon) => set({ icon })}
                  aria-labelledby="bot-form-character-label"
                />
              </div>
              <label className="bot-form-field">
                <span>{t("bots.form.name")}</span>
                <input
                  className="bot-form-name"
                  autoComplete="off"
                  value={values.displayName}
                  onChange={(event) => set({ displayName: event.target.value })}
                  placeholder={t("bots.form.namePlaceholder")}
                  maxLength={80}
                />
              </label>
              <label className="bot-form-field">
                <span>{t("bots.form.helpsWith")}</span>
                <textarea
                  value={values.description}
                  onChange={(event) => set({ description: event.target.value })}
                  placeholder={t("bots.form.helpsWithPlaceholder")}
                  maxLength={BOT_PROFILE_DESCRIPTION_MAX_LENGTH}
                  rows={2}
                />
              </label>
              <label className="bot-form-field">
                <span>
                  {t("bots.form.instructions")} <small>{t("bots.common.optional")}</small>
                </span>
                <textarea
                  value={values.systemPrompt}
                  onChange={(event) => set({ systemPrompt: event.target.value })}
                  placeholder={t("bots.form.instructionsPlaceholder")}
                  maxLength={BOT_PROFILE_INSTRUCTIONS_MAX_LENGTH}
                  rows={4}
                />
              </label>
              {onExamplesChange ? (
                <BotExamplesField
                  examples={examples ?? []}
                  onChange={onExamplesChange}
                  disabled={busy}
                />
              ) : null}
              <BotModelField
                value={{ providerType: values.providerType, modelKey: values.modelKey }}
                onChange={(model) => set(model)}
                disabled={busy}
              />
              <label className="bot-form-field">
                <span>{t("bots.form.worksOn")}</span>
                <select
                  className="bot-form-works-on"
                  value={values.worksOn}
                  onChange={(event) => set({ worksOn: event.target.value as BotWorksOn })}
                >
                  {BOT_WORKS_ON_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(WORKS_ON_LABEL_KEYS[option.value])}
                    </option>
                  ))}
                </select>
                <small className="bot-form-hint">
                  {t(WORKS_ON_DESCRIPTION_KEYS[values.worksOn])}
                </small>
              </label>
              {capacity && !capacity.available ? (
                <p className="bot-form-hint" role="status">
                  {describeTaskComputerCapacity(capacity)}
                </p>
              ) : null}
              {values.worksOn === "own_desktop" ? (
                <>
                  <label className="bot-form-field">
                    <span>{t("bots.form.computerExecution")}</span>
                    <select
                      value={values.executionEnvironment?.backend || "legacy"}
                      onChange={(event) =>
                        set({
                          executionEnvironment:
                            event.target.value === "legacy"
                              ? undefined
                              : {
                                  backend: event.target.value as "bot-desktop" | "cua",
                                  lifetime: "persistent",
                                  inputPaths: [],
                                  outputPaths: [],
                                },
                        })
                      }
                    >
                      <option value="legacy">{t("bots.form.execution.legacy")}</option>
                      <option value="bot-desktop">{t("bots.form.execution.botDesktop")}</option>
                      <option value="cua">{t("bots.form.execution.cua")}</option>
                    </select>
                    <small className="bot-form-hint">
                      {t("bots.form.computerExecutionHint")}
                      {capacity?.available && values.executionEnvironment?.backend === "bot-desktop"
                        ? ` ${describeTaskComputerCapacity(capacity)}`
                        : null}
                    </small>
                  </label>
                  {values.executionEnvironment ? (
                    <>
                      <label className="bot-form-field">
                        <span>{t("bots.form.keepComputer")}</span>
                        <select
                          value={values.executionEnvironment.lifetime}
                          onChange={(event) =>
                            set({
                              executionEnvironment: {
                                ...values.executionEnvironment!,
                                lifetime: event.target.value as "persistent" | "task",
                                ...(event.target.value === "task" ? { space: undefined } : {}),
                              },
                            })
                          }
                        >
                          <option value="persistent">{t("bots.form.lifetime.persistent")}</option>
                          <option value="task">{t("bots.form.lifetime.task")}</option>
                        </select>
                      </label>
                      {values.executionEnvironment.backend === "cua" ? (
                        <label className="bot-form-field">
                          <span>
                            {t("bots.form.existingSpace")}{" "}
                            <small>{t("bots.common.optional")}</small>
                          </span>
                          <input
                            value={values.executionEnvironment.space || ""}
                            disabled={values.executionEnvironment.lifetime === "task"}
                            onChange={(event) =>
                              set({
                                executionEnvironment: {
                                  ...values.executionEnvironment!,
                                  space: event.target.value.trim() || undefined,
                                },
                              })
                            }
                            placeholder={t("bots.form.spacePlaceholder")}
                          />
                          <small className="bot-form-hint">{t("bots.form.spaceHint")}</small>
                        </label>
                      ) : null}
                      <label className="bot-form-field">
                        <span>
                          {t("bots.form.inputFiles")} <small>{t("bots.form.inputFilesHint")}</small>
                        </span>
                        <textarea
                          value={values.executionEnvironment.inputPaths.join("\n")}
                          onChange={(event) =>
                            set({
                              executionEnvironment: {
                                ...values.executionEnvironment!,
                                inputPaths: event.target.value.split("\n").filter(Boolean),
                              },
                            })
                          }
                        />
                      </label>
                      <label className="bot-form-field">
                        <span>
                          {t("bots.form.resultFiles")}{" "}
                          <small>{t("bots.form.resultFilesHint")}</small>
                        </span>
                        <textarea
                          value={values.executionEnvironment.outputPaths.join("\n")}
                          onChange={(event) =>
                            set({
                              executionEnvironment: {
                                ...values.executionEnvironment!,
                                outputPaths: event.target.value.split("\n").filter(Boolean),
                              },
                            })
                          }
                        />
                        <small className="bot-form-hint">{t("bots.form.resultsHint")}</small>
                      </label>
                    </>
                  ) : null}
                </>
              ) : null}
              {values.worksOn === "own_desktop" &&
              values.executionEnvironment?.backend !== "cua" ? (
                <label className="bot-form-field">
                  <span>
                    {t("bots.form.runsOn")} <small>{t("bots.common.optional")}</small>
                  </span>
                  <input
                    className="bot-form-desktop-host"
                    autoComplete="off"
                    spellCheck={false}
                    value={values.desktopHost}
                    onChange={(event) => set({ desktopHost: event.target.value })}
                    placeholder={t("bots.form.runsOnPlaceholder")}
                    maxLength={100}
                  />
                  <small className="bot-form-hint">{t("bots.form.runsOnHint")}</small>
                </label>
              ) : null}
              {values.worksOn === "own_desktop" &&
              values.executionEnvironment?.backend !== "cua" ? (
                <label className="bot-form-field">
                  <span>
                    {t("bots.form.sharedDesktop")} <small>{t("bots.common.optional")}</small>
                  </span>
                  <input
                    className="bot-form-desktop-group"
                    autoComplete="off"
                    spellCheck={false}
                    value={values.desktopGroup}
                    onChange={(event) => set({ desktopGroup: event.target.value })}
                    placeholder={t("bots.form.sharedDesktopPlaceholder")}
                    maxLength={40}
                  />
                  <small className="bot-form-hint">{t("bots.form.sharedDesktopHint")}</small>
                </label>
              ) : null}
              {values.worksOn === "own_desktop" ? (
                <label className="bot-form-field">
                  <span>{t("bots.form.network")}</span>
                  <select
                    className="bot-form-desktop-network"
                    value={values.desktopNetwork}
                    onChange={(event) =>
                      set({ desktopNetwork: event.target.value as BotDesktopNetwork })
                    }
                  >
                    {BOT_DESKTOP_NETWORK_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {t(DESKTOP_NETWORK_LABEL_KEYS[option.value])}
                      </option>
                    ))}
                  </select>
                  <small className="bot-form-hint">
                    {t(DESKTOP_NETWORK_DESCRIPTION_KEYS[values.desktopNetwork])}{" "}
                    {t("bots.form.networkSharedHint")}
                  </small>
                </label>
              ) : null}
              <label className="bot-form-field">
                <span>{t("bots.form.files")}</span>
                <select
                  className="bot-form-file-access"
                  value={values.fileAccess}
                  onChange={(event) => set({ fileAccess: event.target.value as BotFileAccess })}
                >
                  {BOT_FILE_ACCESS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(FILE_ACCESS_LABEL_KEYS[option.value])}
                    </option>
                  ))}
                </select>
                <small className="bot-form-hint">
                  {t(FILE_ACCESS_DESCRIPTION_KEYS[values.fileAccess])}
                </small>
              </label>
            </>
          )}
          {error ? (
            <div className="bot-form-error" role="alert">
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <footer className="bot-form-actions">
          {onDelete ? (
            <button
              type="button"
              className="bot-form-danger"
              onClick={onDelete}
              disabled={loading || busy || unavailable}
            >
              {t("bots.common.deleteBot")}
            </button>
          ) : footnote ? (
            <span className="bot-form-footnote">{footnote}</span>
          ) : null}
          <span className="bot-form-actions-end">
            {onMoreSettings && (
              <button
                type="button"
                className="bot-form-secondary"
                onClick={onMoreSettings}
                disabled={loading || busy || unavailable}
              >
                {t("bots.form.moreSettings")}
              </button>
            )}
            <button
              type="button"
              className="bot-form-secondary"
              onClick={requestClose}
              disabled={busy}
            >
              {t("bots.common.cancel")}
            </button>
            <button
              type="submit"
              className="bot-form-primary"
              disabled={loading || busy || unavailable}
            >
              {busy ? <LoaderCircle className="spinning" size={14} /> : submitIcon}
              {busy ? busyLabel : submitLabel}
            </button>
          </span>
        </footer>
      </form>
    </div>,
    document.body,
  );
}
