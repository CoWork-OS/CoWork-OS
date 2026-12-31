import { useState } from "react";
import { X } from "lucide-react";
import {
  AGENT_SITE_CAPABILITIES,
  normalizeAgentSite,
  type AgentSiteCapability,
  type AgentSiteRule,
  type BrowserAgentPermission,
} from "../../../shared/browser-settings";
import "./agent-site-rules.css";

const CAPABILITY_LABEL: Record<AgentSiteCapability, string> = {
  browse: "Browse",
  act: "Act",
  download: "Download",
  upload: "Upload",
};

const CHOICES: Array<{ value: BrowserAgentPermission | ""; label: string }> = [
  { value: "", label: "Default" },
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "block", label: "Block" },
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
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const site = normalizeAgentSite(draft);
    if (!site) {
      setError("Enter a website such as example.com.");
      return;
    }
    setError(null);
    setDraft("");
    if (rules.some((rule) => rule.site === site)) return;
    onChange([...rules, { site, act: "ask" }]);
  };

  return (
    <div className="agent-sites">
      <div className="agent-sites-header">
        <span className="settings-label agent-sites-title">What CoWork OS may do on each site</span>
        <p className="settings-description">
          Browse opens and reads pages; Act clicks, types and submits; Download and Upload move
          files. A site covers its subdomains. Default means browse and act are allowed and
          downloads and uploads follow the settings above. Block refuses without asking.
        </p>
      </div>
      {rules.length > 0 && (
        <table className="agent-sites-table">
          <thead>
            <tr>
              <th scope="col">Site</th>
              {AGENT_SITE_CAPABILITIES.map((capability) => (
                <th key={capability} scope="col">
                  {CAPABILITY_LABEL[capability]}
                </th>
              ))}
              <th scope="col">
                <span className="agent-sites-sr">Remove</span>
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
                      aria-label={`${CAPABILITY_LABEL[capability]} on ${rule.site}`}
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
                          {choice.label}
                        </option>
                      ))}
                    </select>
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="agent-sites-remove"
                    aria-label={`Remove ${rule.site}`}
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
          aria-label="Website"
          placeholder="example.com"
          value={draft}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="button-small button-secondary">
          Add site
        </button>
      </form>
      {error && (
        <p className="agent-sites-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
