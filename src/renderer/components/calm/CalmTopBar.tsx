import { useCallback, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  Folder,
  FolderPlus,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import type { Workspace } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { useMenuKeyboard } from "./useMenuKeyboard";
import { useDismissable } from "./useDismissable";

export interface CalmAccessOption {
  id: string;
  label: string;
  description?: string;
  danger?: boolean;
}

export interface CalmTopBarProps {
  /** Optional leading content (e.g. the current task title). */
  leading?: ReactNode;
  /** Optional trailing content rendered before the access shield. */
  trailing?: ReactNode;
  scope: {
    label: string;
    workspaces: Workspace[];
    activeWorkspaceId?: string;
    onSelect: (workspace: Workspace) => void;
    onNewFolder: () => void;
    /** Explains why the native folder picker is unavailable in this host. */
    onNewFolderDisabledReason?: string;
    /** Browser workspaces must not disclose the server's filesystem paths. */
    showWorkspacePaths?: boolean;
    /** Called when the menu opens, to refresh the recent folders list. */
    onOpen?: () => void;
  };
  /** Omit where there is no task access profile to show (e.g. Build). */
  access?: {
    label: string;
    /** Caveats about the current profile, shown in the button's tooltip. */
    notice?: string | null;
    selectedId?: string;
    isFullAccess: boolean;
    options: CalmAccessOption[];
    onSelect: (id: string) => void;
    onConfigure: () => void;
  };
}

export type CalmFolderMenuProps = CalmTopBarProps["scope"];

export function getFolderActionAvailability(scope: CalmFolderMenuProps) {
  const reason = scope.onNewFolderDisabledReason?.trim() || null;
  return { available: reason === null, reason };
}

/** Folder picker (recent folders + "Work in another folder…"). */
export function CalmFolderMenu({ scope }: { scope: CalmFolderMenuProps }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(ref, open, close);
  useMenuKeyboard(ref, open, close);
  const newFolderAvailability = getFolderActionAvailability(scope);

  return (
    <div className="calm-menu" ref={ref}>
      <button
        type="button"
        className={`calm-topbar-button calm-scope-button ${open ? "open" : ""}`}
        onClick={() => {
          if (!open) scope.onOpen?.();
          setOpen((value) => !value);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Where this work happens"
      >
        <Folder size={14} aria-hidden="true" />
        <span className="calm-topbar-button-label">{scope.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="calm-popover" role="menu">
          {scope.workspaces.length > 0 && (
            <>
              <div className="calm-popover-heading">Recent folders</div>
              <div className="calm-popover-scroll">
                {scope.workspaces.slice(0, 10).map((workspace) => {
                  const active = workspace.id === scope.activeWorkspaceId;
                  return (
                    <button
                      key={workspace.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`calm-popover-item ${active ? "selected" : ""}`}
                      onClick={() => {
                        close();
                        scope.onSelect(workspace);
                      }}
                    >
                      <span className="calm-popover-item-copy">
                        <span className="calm-popover-item-title">{workspace.name}</span>
                        {scope.showWorkspacePaths !== false && (
                          <span className="calm-popover-item-desc">{workspace.path}</span>
                        )}
                      </span>
                      {active && <Check size={15} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
              <div className="calm-popover-divider" />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            className="calm-popover-item calm-popover-footer-item"
            disabled={!newFolderAvailability.available}
            title={newFolderAvailability.reason || undefined}
            aria-describedby={
              newFolderAvailability.reason ? "calm-folder-picker-unavailable" : undefined
            }
            onClick={() => {
              close();
              scope.onNewFolder();
            }}
          >
            <FolderPlus size={15} aria-hidden="true" />
            <span className="calm-popover-item-copy">
              <span className="calm-popover-item-title">Work in another folder…</span>
              {newFolderAvailability.reason && (
                <span id="calm-folder-picker-unavailable" className="calm-popover-item-desc">
                  {newFolderAvailability.reason}
                </span>
              )}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

export type CalmAccessMenuProps = NonNullable<CalmTopBarProps["access"]>;

/**
 * Shield button + menu for the task access profile. Lives in the composer;
 * `placement="up"` opens the menu above the button.
 */
export function CalmAccessMenu({
  access,
  placement = "down",
}: {
  access: CalmAccessMenuProps;
  placement?: "down" | "up";
}) {
  const { t, language } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(ref, open, close);
  useMenuKeyboard(ref, open, close);
  const Icon = access.isFullAccess ? ShieldAlert : ShieldCheck;
  const buttonAria = t("conversation.accessProfile.buttonAria", { label: access.label });

  return (
    <div
      className={`calm-menu calm-access-menu ${placement === "up" ? "calm-menu-up" : ""}`}
      ref={ref}
      lang={language}
    >
      <button
        type="button"
        className={`calm-icon-button calm-access-button ${access.isFullAccess ? "danger" : ""} ${
          open ? "open" : ""
        }`}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={buttonAria}
        title={
          access.notice
            ? t("conversation.accessProfile.buttonTitleWithNotice", {
                label: access.label,
                notice: access.notice,
              })
            : buttonAria
        }
      >
        <Icon size={18} aria-hidden="true" />
      </button>
      {open && (
        <div
          className={`calm-popover ${placement === "up" ? "calm-popover-up" : "calm-popover-right"}`}
          role="menu"
          lang={language}
        >
          <div className="calm-popover-heading">
            {t("conversation.accessProfile.popoverHeading")}
          </div>
          {/* A profile that no longer exists still shows as the current, checked choice. */}
          {!access.options.some((option) => option.id === access.selectedId) && (
            <button
              type="button"
              className="calm-popover-item selected current-only"
              role="menuitemradio"
              aria-checked="true"
              aria-disabled="true"
            >
              <Icon size={15} aria-hidden="true" />
              <span className="calm-popover-item-copy">
                <span className="calm-popover-item-title">{access.label}</span>
              </span>
              <Check size={15} className="calm-popover-item-check" aria-hidden="true" />
            </button>
          )}
          {access.options.map((option) => {
            const active = option.id === access.selectedId;
            const OptionIcon = option.danger ? ShieldAlert : ShieldCheck;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`calm-popover-item ${active ? "selected" : ""} ${
                  option.danger ? "danger" : ""
                }`}
                onClick={() => {
                  close();
                  access.onSelect(option.id);
                }}
                title={option.description}
              >
                <OptionIcon size={15} aria-hidden="true" />
                <span className="calm-popover-item-copy">
                  <span className="calm-popover-item-title">{option.label}</span>
                </span>
                {active && (
                  <Check size={15} className="calm-popover-item-check" aria-hidden="true" />
                )}
              </button>
            );
          })}
          <div className="calm-popover-divider" />
          <button
            type="button"
            role="menuitem"
            className="calm-popover-item calm-popover-footer-item"
            onClick={() => {
              close();
              access.onConfigure();
            }}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            <span className="calm-popover-item-title">
              {t("conversation.accessProfile.configureProfiles")}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
