import { useState } from "react";
import { X } from "lucide-react";
import {
  AGENT_SITE_CAPABILITIES,
  normalizeAgentSite,
  type AgentSiteCapability,
  type AgentSiteRule,
  type BrowserAgentPermission,
} from "../../../shared/browser-settings";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import "./agent-site-rules.css";

const CAPABILITY_LABEL: Record<AgentSiteCapability, CatalogStringKey> = {
  browse: "browserWorkbench.agentSites.capabilityBrowse",
  act: "browserWorkbench.agentSites.capabilityAct",
  download: "browserWorkbench.agentSites.capabilityDownload",
  upload: "browserWorkbench.agentSites.capabilityUpload",
};

const CHOICES: Array<{ value: BrowserAgentPermission | ""; labelKey: CatalogStringKey }> = [
  { value: "", labelKey: "browserWorkbench.common.default" },
  { value: "allow", labelKey: "browserWorkbench.common.allow" },
  { value: "ask", labelKey: "browserWorkbench.common.ask" },
  { value: "block", labelKey: "browserWorkbench.common.block" },
];

/** The next rules after setting one capability of one site ("" goes back to the default). */
export function withSitePermission(
  rules: readonly AgentSiteRule[],
  site: string,
  capability: AgentSiteCapability,
  permission: BrowserAgentPermission | "",
): AgentSiteRule[] {
  return rules.map((rule) => {
    if (rule.site !== site) return rule;
    const next: AgentSiteRule = { ...rule };
    if (permission) next[capability] = permission;
    else delete next[capability];
    return next;
  });
}

/**
 * Settings > Browser: what CoWork may do on each website when it drives the browser. Browse
 * opens and reads pages, Act clicks, types and submits, Download and Upload move files.
 */
export function AgentSiteRulesEditor({
  rules,
  onChange,
}: {
  rules: readonly AgentSiteRule[];
  onChange: (rules: AgentSiteRule[]) => void;
}) {
  const { language, t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<CatalogStringKey | null>(null);

  const add = () => {
    const site = normalizeAgentSite(draft);
    if (!site) {
      setError("browserWorkbench.agentSites.invalidSite");
      return;
    }
    setError(null);
    setDraft("");
    if (rules.some((rule) => rule.site === site)) return;
    onChange([...rules, { site, act: "ask" }]);
  };

  return (
    <div className="agent-sites" lang={language}>
      <div className="agent-sites-header">
        <span className="settings-label agent-sites-title">
          {t("browserWorkbench.agentSites.title")}
        </span>
        <p className="settings-description">{t("browserWorkbench.agentSites.description")}</p>
      </div>
      {rules.length > 0 && (
        <table className="agent-sites-table">
          <thead>
            <tr>
              <th scope="col">{t("browserWorkbench.agentSites.site")}</th>
              {AGENT_SITE_CAPABILITIES.map((capability) => (
                <th key={capability} scope="col">
                  {t(CAPABILITY_LABEL[capability])}
                </th>
              ))}
              <th scope="col">
                <span className="agent-sites-sr">{t("browserWorkbench.agentSites.remove")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={rule.site}>
                <td className="agent-sites-site">{rule.site}</td>
                {AGENT_SITE_CAPABILITIES.map((capability) => (
                  <td key={capability}>
                    <select
                      className="settings-select agent-sites-select"
                      aria-label={t("browserWorkbench.agentSites.permissionAria", {
                        capability: t(CAPABILITY_LABEL[capability]),
                        site: rule.site,
                      })}
                      value={rule[capability] ?? ""}
                      onChange={(event) =>
                        onChange(
                          withSitePermission(
                            rules,
                            rule.site,
                            capability,
                            event.target.value as BrowserAgentPermission | "",
                          ),
                        )
                      }
                    >
                      {CHOICES.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {t(choice.labelKey)}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="agent-sites-remove"
                    aria-label={t("browserWorkbench.agentSites.removeSite", {
                      site: rule.site,
                    })}
                    onClick={() => onChange(rules.filter((item) => item.site !== rule.site))}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form
        className="agent-sites-add"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <input
          type="text"
          className="settings-input agent-sites-input"
          aria-label={t("browserWorkbench.agentSites.websiteAria")}
          placeholder="example.com"
          value={draft}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="button-small button-secondary">
          {t("browserWorkbench.agentSites.addSite")}
        </button>
      </form>
      {error && (
        <p className="agent-sites-error" role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}
