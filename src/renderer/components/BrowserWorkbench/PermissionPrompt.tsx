import { Camera, Globe2, MapPin, Mic, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CatalogStringKey, Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

export type BrowserPermissionPromptRequest = {
  requestId: string;
  tabId: string;
  origin: string;
  permissions: string[];
  externalUrl?: string;
};

export type BrowserPermissionChoice = "allow-once" | "allow-always" | "block" | "dismiss";

/** How often open prompts are checked against the main process while any are shown. */
export const PERMISSION_PROMPT_SYNC_MS = 5_000;

/**
 * Prompts still worth showing: the ones the main process is still waiting on
 * (it drops them on its timeout or when the page's process goes away), minus
 * those already answered here and those of tabs that no longer exist.
 */
export function livePermissionRequests<T extends BrowserPermissionPromptRequest>(
  pending: readonly T[],
  answeredRequestIds: ReadonlySet<string>,
  tabIds: ReadonlySet<string>,
): T[] {
  return pending.filter(
    (request) => !answeredRequestIds.has(request.requestId) && tabIds.has(request.tabId),
  );
}

const PERMISSION_LABEL_KEYS: Record<string, CatalogStringKey> = {
  camera: "browserWorkbench.permission.camera",
  microphone: "browserWorkbench.permission.microphone",
  geolocation: "browserWorkbench.permission.geolocation",
  notifications: "browserWorkbench.permission.notifications",
  "clipboard-read": "browserWorkbench.permission.clipboardRead",
  midi: "browserWorkbench.permission.midi",
  midiSysex: "browserWorkbench.permission.midiSysex",
  hid: "browserWorkbench.permission.hid",
  serial: "browserWorkbench.permission.serial",
  usb: "browserWorkbench.permission.usb",
  pointerLock: "browserWorkbench.permission.pointerLock",
  keyboardLock: "browserWorkbench.permission.keyboardLock",
  openExternal: "browserWorkbench.permission.openExternal",
  fileSystem: "browserWorkbench.permission.fileSystem",
};

const PERMISSION_ICONS: Record<string, LucideIcon> = {
  camera: Camera,
  microphone: Mic,
  geolocation: MapPin,
};

function describePermissionRequest(permissions: string[], t: Translator): string {
  const labels = permissions.map((permission) => {
    const key = PERMISSION_LABEL_KEYS[permission];
    return key ? t(key) : permission;
  });
  if (labels.length <= 1) {
    return labels[0] || t("browserWorkbench.permission.fallback");
  }
  return t("browserWorkbench.permission.listAnd", {
    allButLast: labels.slice(0, -1).join(", "),
    last: labels[labels.length - 1],
  });
}

function originLabel(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}

/** Site permission prompt docked at the top of the tab that asked. */
export function PermissionPrompt({
  request,
  onRespond,
  docked = false,
}: {
  request: BrowserPermissionPromptRequest;
  onRespond: (requestId: string, choice: BrowserPermissionChoice) => void;
  /** Native tab engine: shown in the strip above the page instead of floating over it. */
  docked?: boolean;
}) {
  const { language, t } = useTranslation();
  const Icon = PERMISSION_ICONS[request.permissions[0]] || Globe2;
  return (
    <div
      className={`browser-workbench-permission ${docked ? "is-docked" : ""}`}
      role="dialog"
      aria-label={t("browserWorkbench.permission.aria")}
      lang={language}
    >
      <Icon className="browser-workbench-permission-icon" size={16} aria-hidden="true" />
      <div className="browser-workbench-permission-text">
        <strong>{originLabel(request.origin)}</strong>{" "}
        {t("browserWorkbench.permission.request", {
          permission: describePermissionRequest(request.permissions, t),
        })}
        {request.externalUrl ? (
          <span className="browser-workbench-permission-detail" title={request.externalUrl}>
            {request.externalUrl}
          </span>
        ) : null}
      </div>
      <div className="browser-workbench-permission-actions">
        <button type="button" onClick={() => onRespond(request.requestId, "block")}>
          {t("browserWorkbench.permission.neverAllow")}
        </button>
        <button type="button" onClick={() => onRespond(request.requestId, "allow-once")}>
          {t("browserWorkbench.permission.allowOnce")}
        </button>
        <button
          type="button"
          className="is-primary"
          onClick={() => onRespond(request.requestId, "allow-always")}
        >
          {t("browserWorkbench.common.alwaysAllow")}
        </button>
      </div>
      <button
        type="button"
        className="browser-workbench-permission-close"
        aria-label={t("browserWorkbench.permission.dismiss")}
        onClick={() => onRespond(request.requestId, "dismiss")}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
