import { ModalDialog } from "./ModalDialog";
import { useState } from "react";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { useTranslation } from "../i18n/useTranslation";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";

export interface ConnectorEnvField {
  key: string;
  label: string;
  placeholder?: string;
  type?: "text" | "password";
}

interface ConnectorEnvModalProps {
  serverId: string;
  serverName: string;
  initialEnv?: Record<string, string>;
  fields: ConnectorEnvField[];
  onClose: () => void;
  onSaved: () => void;
}

export function ConnectorEnvModal({
  serverId,
  serverName,
  initialEnv = {},
  fields,
  onClose,
  onSaved,
}: ConnectorEnvModalProps) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const seeded: Record<string, string> = {};
    fields.forEach((field) => {
      seeded[field.key] = initialEnv[field.key] || "";
    });
    return seeded;
  });
  const { language, t } = useTranslation();
  const emit = (key: string) => (translate as (l: string, k: string) => string)(getLanguage(), key);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mergeEnv = (): Record<string, string> => {
    const merged: Record<string, string> = { ...initialEnv };
    Object.entries(values).forEach(([key, value]) => {
      if (!value) {
        delete merged[key];
      } else {
        merged[key] = value;
      }
    });
    return merged;
  };

  const reconnectServer = async () => {
    try {
      await invokeMcpApi("disconnectMCPServer", serverId);
    } catch {
      // ignore
    }
    await invokeMcpApi("connectMCPServer", serverId);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await invokeMcpApi("updateMCPServer", serverId, { env: mergeEnv() });
      await reconnectServer();
      onSaved();
      onClose();
    } catch (err: Any) {
      setError(err.message || emit("settings.connectors.components.modal.failedToSaveCredentials"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mcp-modal-overlay" onClick={onClose} lang={language}>
      <ModalDialog
        onClose={onClose}
        aria-label={t("settings.connectors.components.modal.configurationAria", { serverName })}
        className="mcp-modal connector-setup-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mcp-modal-header">
          <div className="registry-details-title">
            <h3>
              {t("settings.connectors.components.modal.configurationHeading", { serverName })}
            </h3>
          </div>
          <button className="mcp-modal-close" onClick={onClose}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="mcp-modal-content">
          {fields.map((field) => (
            <div key={field.key} className="settings-field">
              <label>{field.label}</label>
              <input
                className="settings-input"
                type={field.type || "text"}
                placeholder={field.placeholder}
                value={values[field.key] || ""}
                onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}
              />
            </div>
          ))}

          <div className="connector-setup-actions">
            <button className="button-primary" onClick={handleSave} disabled={saving}>
              {saving
                ? t("settings.connectors.components.modal.saving")
                : t("settings.connectors.components.modal.saveCredentials")}
            </button>
          </div>

          {error && (
            <div className="mcp-server-error">
              <span className="mcp-error-icon">⚠</span>
              {error}
            </div>
          )}
        </div>
      </ModalDialog>
    </div>
  );
}
