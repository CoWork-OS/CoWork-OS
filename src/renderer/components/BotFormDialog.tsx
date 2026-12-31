import type { ExecutionEnvironmentSelection } from "../../shared/execution-environment";
import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, LoaderCircle, X } from "lucide-react";
import { resolveBotMascot } from "../../shared/bot-mascots";
import {
  BOT_PROFILE_DESCRIPTION_MAX_LENGTH,
  BOT_PROFILE_INSTRUCTIONS_MAX_LENGTH,
} from "../utils/bot-profile";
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
export function describeDesktopHostError(values: BotFormValues): string | null {
  if (values.worksOn !== "own_desktop") return null;
  if (values.executionEnvironment?.backend === "cua") {
    if (values.desktopNetwork === "off")
      return "Cua cannot enforce No network. Choose a Docker / Podman computer for offline work.";
    return null;
  }
  const host = values.desktopHost.trim();
  if (host && !isValidDesktopHost(host)) {
    return "Runs on needs an SSH host from your SSH config, like my-server or me@example.com.";
  }
  const group = values.desktopGroup.trim().toLowerCase();
  if (group && !isValidDesktopGroup(group)) {
    return "A shared desktop's name uses lowercase letters, digits and dashes, like research-team.";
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
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </header>

        <div className="bot-form-content">
          {loading ? (
            <div className="bot-form-state" aria-busy="true">
              <LoaderCircle className="spinning" size={18} />
              Loading bot…
            </div>
          ) : unavailable ? null : (
            <>
              <div className="bot-form-field">
                <span id="bot-form-character-label">Character</span>
                <BotIconPicker
                  value={values.icon}
                  onChange={(icon) => set({ icon })}
                  aria-labelledby="bot-form-character-label"
                />
              </div>
              <label className="bot-form-field">
                <span>Name</span>
                <input
                  className="bot-form-name"
                  autoComplete="off"
                  value={values.displayName}
                  onChange={(event) => set({ displayName: event.target.value })}
                  placeholder="Research bot"
                  maxLength={80}
                />
              </label>
              <label className="bot-form-field">
                <span>What it helps with</span>
                <textarea
                  value={values.description}
                  onChange={(event) => set({ description: event.target.value })}
                  placeholder="Keeps an eye on our metrics and flags what changed."
                  maxLength={BOT_PROFILE_DESCRIPTION_MAX_LENGTH}
                  rows={2}
                />
              </label>
              <label className="bot-form-field">
                <span>
                  Instructions <small>optional</small>
                </span>
                <textarea
                  value={values.systemPrompt}
                  onChange={(event) => set({ systemPrompt: event.target.value })}
                  placeholder="How it should work, what to avoid, how to report back."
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
                <span>Works on</span>
                <select
                  className="bot-form-works-on"
                  value={values.worksOn}
                  onChange={(event) => set({ worksOn: event.target.value as BotWorksOn })}
                >
                  {BOT_WORKS_ON_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <small className="bot-form-hint">
                  {BOT_WORKS_ON_OPTIONS.find((option) => option.value === values.worksOn)
                    ?.description ?? ""}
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
                    <span>Computer execution</span>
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
                      <option value="legacy">Desktop tools only (current behavior)</option>
                      <option value="bot-desktop">All work in its Docker / Podman computer</option>
                      <option value="cua">All work in a Cua Space</option>
                    </select>
                    <small className="bot-form-hint">
                      Commands, files and browser work share one computer. Unsupported host tools
                      are unavailable.
                      {capacity?.available && values.executionEnvironment?.backend === "bot-desktop"
                        ? ` ${describeTaskComputerCapacity(capacity)}`
                        : null}
                    </small>
                  </label>
                  {values.executionEnvironment ? (
                    <>
                      <label className="bot-form-field">
                        <span>Keep this computer</span>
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
                          <option value="persistent">Across this bot's tasks</option>
                          <option value="task">Fresh computer for each task</option>
                        </select>
                      </label>
                      {values.executionEnvironment.backend === "cua" ? (
                        <label className="bot-form-field">
                          <span>
                            Existing Space <small>optional</small>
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
                            placeholder="Space ID; leave empty to create one"
                          />
                          <small className="bot-form-hint">
                            Requires Cua Spaces and a Linux Space with Python and Chromium. Existing
                            Spaces are retained.
                          </small>
                        </label>
                      ) : null}
                      <label className="bot-form-field">
                        <span>
                          Input files <small>one workspace path per line</small>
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
                          Result files <small>one guest path per line</small>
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
                        <small className="bot-form-hint">
                          Selected results are saved before a fresh computer is deleted. Other files
                          on that computer are discarded.
                        </small>
                      </label>
                    </>
                  ) : null}
                </>
              ) : null}
              {values.worksOn === "own_desktop" &&
              values.executionEnvironment?.backend !== "cua" ? (
                <label className="bot-form-field">
                  <span>
                    Runs on <small>optional</small>
                  </span>
                  <input
                    className="bot-form-desktop-host"
                    autoComplete="off"
                    spellCheck={false}
                    value={values.desktopHost}
                    onChange={(event) => set({ desktopHost: event.target.value })}
                    placeholder="This computer"
                    maxLength={100}
                  />
                  <small className="bot-form-hint">
                    Leave empty for this computer, or enter an SSH host from your SSH config (like
                    my-server) to run the desktop on your own server with Docker. Run "ssh
                    my-server" once first so CoWork OS can trust it.
                  </small>
                </label>
              ) : null}
              {values.worksOn === "own_desktop" &&
              values.executionEnvironment?.backend !== "cua" ? (
                <label className="bot-form-field">
                  <span>
                    Shared desktop <small>optional</small>
                  </span>
                  <input
                    className="bot-form-desktop-group"
                    autoComplete="off"
                    spellCheck={false}
                    value={values.desktopGroup}
                    onChange={(event) => set({ desktopGroup: event.target.value })}
                    placeholder="Its own desktop"
                    maxLength={40}
                  />
                  <small className="bot-form-hint">
                    Leave empty for a desktop only this bot uses. Bots with the same name here share
                    one desktop: its files, browser and sign-ins, so any of them can act as the
                    others there.
                  </small>
                </label>
              ) : null}
              {values.worksOn === "own_desktop" ? (
                <label className="bot-form-field">
                  <span>Network</span>
                  <select
                    className="bot-form-desktop-network"
                    value={values.desktopNetwork}
                    onChange={(event) =>
                      set({ desktopNetwork: event.target.value as BotDesktopNetwork })
                    }
                  >
                    {BOT_DESKTOP_NETWORK_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <small className="bot-form-hint">
                    {BOT_DESKTOP_NETWORK_OPTIONS.find(
                      (option) => option.value === values.desktopNetwork,
                    )?.description ?? ""}{" "}
                    A shared desktop uses the narrowest setting of its bots.
                  </small>
                </label>
              ) : null}
              <label className="bot-form-field">
                <span>Files</span>
                <select
                  className="bot-form-file-access"
                  value={values.fileAccess}
                  onChange={(event) => set({ fileAccess: event.target.value as BotFileAccess })}
                >
                  {BOT_FILE_ACCESS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <small className="bot-form-hint">
                  {BOT_FILE_ACCESS_OPTIONS.find((option) => option.value === values.fileAccess)
                    ?.description ?? ""}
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
              Delete bot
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
                More settings
              </button>
            )}
            <button
              type="button"
              className="bot-form-secondary"
              onClick={requestClose}
              disabled={busy}
            >
              Cancel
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
