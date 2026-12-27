import { useEffect, useState } from "react";
import type {
  ContactIdentity,
  ContactIdentityCandidate,
  ContactIdentityCoverageStats,
  ContactIdentityHandleType,
  ContactIdentitySearchResult,
} from "../../shared/mailbox";
import type { CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

interface ContactIdentitySettingsProps {
  workspaceId?: string;
}

function statCard(label: string, value: number) {
  return (
    <div
      key={label}
      style={{
        padding: "14px",
        borderRadius: "var(--radius-md)",
        border: "1px solid var(--color-border-subtle)",
        background: "var(--color-bg-secondary)",
      }}
    >
      <div style={{ fontSize: "1.3rem", fontWeight: 700, color: "var(--color-text-primary)" }}>
        {value}
      </div>
      <div style={{ marginTop: "4px", fontSize: "0.76rem", color: "var(--color-text-muted)" }}>
        {label}
      </div>
    </div>
  );
}

const MANUAL_HANDLE_TYPES: Array<{ value: ContactIdentityHandleType; labelKey: CatalogStringKey }> =
  [
    { value: "email", labelKey: "settings.connectors.identity.handleEmail" },
    { value: "slack_user_id", labelKey: "settings.connectors.identity.handleSlack" },
    { value: "teams_user_id", labelKey: "settings.connectors.identity.handleTeams" },
    { value: "whatsapp_e164", labelKey: "settings.connectors.identity.handleWhatsApp" },
    { value: "signal_e164", labelKey: "settings.connectors.identity.handleSignal" },
    { value: "imessage_handle", labelKey: "settings.connectors.identity.handleIMessage" },
    { value: "crm_contact_id", labelKey: "settings.connectors.identity.handleCRM" },
  ];

export function ContactIdentitySettings({ workspaceId }: ContactIdentitySettingsProps) {
  const { t, language } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<ContactIdentityCoverageStats | null>(null);
  const [candidates, setCandidates] = useState<ContactIdentityCandidate[]>([]);
  const [identities, setIdentities] = useState<ContactIdentity[]>([]);
  const [manualSearchQuery, setManualSearchQuery] = useState("");
  const [manualSearchResults, setManualSearchResults] = useState<ContactIdentitySearchResult[]>([]);
  const [manualSearchLoading, setManualSearchLoading] = useState(false);
  const [manualTargetIdentityId, setManualTargetIdentityId] = useState("");
  const [manualHandleType, setManualHandleType] = useState<ContactIdentityHandleType>("email");
  const [manualHandleValue, setManualHandleValue] = useState("");
  const [manualHandleDisplayValue, setManualHandleDisplayValue] = useState("");
  const [manualBusyKey, setManualBusyKey] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [nextStats, nextCandidates] = await Promise.all([
        window.electronAPI.getContactIdentityCoverageStats(workspaceId),
        window.electronAPI.listIdentityCandidates(workspaceId),
      ]);
      setStats(nextStats);
      setCandidates(nextCandidates);
      setIdentities(await window.electronAPI.listContactIdentities(workspaceId));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [workspaceId]);

  const runAction = async (id: string, action: () => Promise<unknown>) => {
    try {
      setBusyId(id);
      await action();
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const runManualAction = async (id: string, action: () => Promise<unknown>) => {
    try {
      setManualBusyKey(id);
      await action();
      await load();
      if (manualSearchQuery.trim()) {
        await runManualSearch(manualSearchQuery.trim());
      }
    } finally {
      setManualBusyKey(null);
    }
  };

  const runManualSearch = async (query: string) => {
    if (!workspaceId || !query.trim()) {
      setManualSearchResults([]);
      return;
    }
    setManualSearchLoading(true);
    try {
      const results = await window.electronAPI.searchIdentityLinkTargets(
        workspaceId,
        query.trim(),
        24,
      );
      setManualSearchResults(results);
    } finally {
      setManualSearchLoading(false);
    }
  };

  const handleManualLink = async (result: ContactIdentitySearchResult) => {
    if (!workspaceId || !manualTargetIdentityId) return;
    await runManualAction(result.id, () =>
      window.electronAPI.linkIdentityHandle({
        workspaceId,
        contactIdentityId: manualTargetIdentityId,
        handleType: result.handleType,
        normalizedValue: result.normalizedValue,
        displayValue: manualHandleDisplayValue.trim() || result.displayValue,
        source: result.source,
        channelId: result.channelId,
        channelType: result.channelType,
        channelUserId: result.channelUserId,
      }),
    );
  };

  const sections: Array<{
    key: ContactIdentityCandidate["status"];
    title: string;
    empty: string;
  }> = [
    {
      key: "suggested",
      title: t("settings.connectors.identity.sectionSuggested"),
      empty: t("settings.connectors.identity.emptySuggested"),
    },
    {
      key: "confirmed",
      title: t("settings.connectors.identity.sectionConfirmed"),
      empty: t("settings.connectors.identity.emptyConfirmed"),
    },
    {
      key: "rejected",
      title: t("settings.connectors.identity.sectionRejected"),
      empty: t("settings.connectors.identity.emptyRejected"),
    },
    {
      key: "auto_linked",
      title: t("settings.connectors.identity.sectionAutoLinked"),
      empty: t("settings.connectors.identity.emptyAutoLinked"),
    },
  ];

  return (
    <div className="more-channels-panel" lang={language}>
      <div className="more-channels-header">
        <h2>{t("settings.connectors.identity.heading")}</h2>
        <p className="settings-description">{t("settings.connectors.identity.description")}</p>
      </div>

      {loading ? (
        <div className="settings-card" lang={language}>
          {t("settings.connectors.identity.loading")}
        </div>
      ) : (
        <div style={{ display: "grid", gap: "16px" }}>
          <div>
            <div
              style={{ fontSize: "0.92rem", fontWeight: 700, color: "var(--color-text-primary)" }}
            >
              {t("settings.connectors.identity.manualHeading")}
            </div>
            <div
              style={{
                marginTop: "4px",
                fontSize: "0.78rem",
                color: "var(--color-text-muted)",
                lineHeight: 1.5,
              }}
            >
              {t("settings.connectors.identity.manualDescription")}
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 0.8fr) auto",
                gap: "8px",
                marginTop: "12px",
              }}
            >
              <input
                value={manualSearchQuery}
                onChange={(event) => setManualSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    void runManualSearch(manualSearchQuery);
                  }
                }}
                placeholder={t("settings.connectors.identity.searchPlaceholder")}
                className="settings-input"
              />
              <select
                value={manualTargetIdentityId}
                onChange={(event) => setManualTargetIdentityId(event.target.value)}
                className="settings-select"
              >
                <option value="">{t("settings.connectors.identity.chooseIdentity")}</option>
                {identities.map((identity) => (
                  <option key={identity.id} value={identity.id}>
                    {identity.displayName}
                    {identity.primaryEmail ? ` · ${identity.primaryEmail}` : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="settings-button small"
                onClick={() => void runManualSearch(manualSearchQuery)}
                disabled={manualSearchLoading || !workspaceId || !manualSearchQuery.trim()}
              >
                {manualSearchLoading
                  ? t("settings.connectors.identity.searching")
                  : t("settings.connectors.identity.search")}
              </button>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
                gap: "8px",
                marginTop: "10px",
              }}
            >
              <select
                value={manualHandleType}
                onChange={(event) =>
                  setManualHandleType(event.target.value as ContactIdentityHandleType)
                }
                className="settings-select"
              >
                {MANUAL_HANDLE_TYPES.map((handleType) => (
                  <option key={handleType.value} value={handleType.value}>
                    {t(handleType.labelKey)}
                  </option>
                ))}
              </select>
              <input
                value={manualHandleValue}
                onChange={(event) => setManualHandleValue(event.target.value)}
                placeholder={t("settings.connectors.identity.handleValuePlaceholder")}
                className="settings-input"
              />
              <input
                value={manualHandleDisplayValue}
                onChange={(event) => setManualHandleDisplayValue(event.target.value)}
                placeholder={t("settings.connectors.identity.displayLabelPlaceholder")}
                className="settings-input"
              />
            </div>

            <div style={{ marginTop: "10px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="settings-button small"
                onClick={() => {
                  setManualHandleValue(manualSearchQuery.trim());
                  setManualHandleDisplayValue(manualSearchQuery.trim());
                }}
                disabled={!manualSearchQuery.trim()}
              >
                {t("settings.connectors.identity.copySearch")}
              </button>
              <button
                type="button"
                className="settings-button small"
                onClick={() => {
                  setManualSearchQuery("");
                  setManualSearchResults([]);
                }}
              >
                {t("settings.connectors.identity.clearSearch")}
              </button>
              <button
                type="button"
                className="settings-button small"
                onClick={() => {
                  if (!workspaceId || !manualTargetIdentityId || !manualHandleValue.trim()) return;
                  void runManualAction(`manual:${manualTargetIdentityId}:${manualHandleType}`, () =>
                    window.electronAPI.linkIdentityHandle({
                      workspaceId,
                      contactIdentityId: manualTargetIdentityId,
                      handleType: manualHandleType,
                      normalizedValue: manualHandleValue.trim(),
                      displayValue: manualHandleDisplayValue.trim() || manualHandleValue.trim(),
                      source: "manual",
                    }),
                  );
                }}
                disabled={!workspaceId || !manualTargetIdentityId || !manualHandleValue.trim()}
              >
                {t("settings.connectors.identity.linkManual")}
              </button>
            </div>

            {!!manualSearchResults.length && (
              <div style={{ marginTop: "14px", display: "grid", gap: "8px" }}>
                {manualSearchResults.map((result) => (
                  <div
                    key={result.id}
                    style={{
                      padding: "12px",
                      borderRadius: "var(--radius-md)",
                      border: "1px solid var(--color-border-subtle)",
                      background: "var(--color-bg-elevated)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "10px" }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: "0.84rem",
                            fontWeight: 600,
                            color: "var(--color-text-primary)",
                          }}
                        >
                          {result.displayValue}
                        </div>
                        <div
                          style={{
                            marginTop: "4px",
                            fontSize: "0.74rem",
                            color: "var(--color-text-muted)",
                          }}
                        >
                          {result.sourceLabel} · {result.handleType} ·{" "}
                          {t("settings.connectors.identity.matchPercent", {
                            percent: Math.round(result.confidence * 100),
                          })}
                        </div>
                        <div
                          style={{
                            marginTop: "4px",
                            fontSize: "0.72rem",
                            color: "var(--color-text-secondary)",
                          }}
                        >
                          {result.normalizedValue}
                          {result.linkedIdentityName
                            ? ` · ${t("settings.connectors.identity.linkedTo", {
                                name: result.linkedIdentityName,
                              })}`
                            : ""}
                        </div>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          gap: "6px",
                          flexWrap: "wrap",
                          justifyContent: "flex-end",
                        }}
                      >
                        <button
                          type="button"
                          className="settings-button small"
                          onClick={() => {
                            setManualHandleType(result.handleType);
                            setManualHandleValue(result.normalizedValue);
                            setManualHandleDisplayValue(result.displayValue);
                          }}
                        >
                          {t("settings.connectors.identity.fillForm")}
                        </button>
                        <button
                          type="button"
                          className="settings-button small"
                          onClick={() => void handleManualLink(result)}
                          disabled={
                            manualBusyKey === result.id || !manualTargetIdentityId || !workspaceId
                          }
                        >
                          {manualBusyKey === result.id
                            ? t("settings.connectors.identity.linking")
                            : t("settings.connectors.identity.link")}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
              gap: "10px",
            }}
          >
            {statCard(
              t("settings.connectors.identity.statResolvedMailbox"),
              stats?.resolvedMailboxContacts || 0,
            )}
            {statCard(t("settings.connectors.identity.statSuggested"), stats?.suggestedLinks || 0)}
            {statCard(t("settings.connectors.identity.statConfirmed"), stats?.confirmedLinks || 0)}
            {statCard(t("settings.connectors.identity.statRejected"), stats?.rejectedLinks || 0)}
            {statCard(
              t("settings.connectors.identity.statUnresolvedSlack"),
              stats?.unresolvedSlackUsers || 0,
            )}
            {statCard(
              t("settings.connectors.identity.statUnresolvedTeams"),
              stats?.unresolvedTeamsUsers || 0,
            )}
            {statCard(
              t("settings.connectors.identity.statUnresolvedWhatsApp"),
              stats?.unresolvedWhatsAppUsers || 0,
            )}
            {statCard(
              t("settings.connectors.identity.statUnresolvedSignal"),
              stats?.unresolvedSignalUsers || 0,
            )}
            {statCard(
              t("settings.connectors.identity.statUnresolvedIMessage"),
              stats?.unresolvedImessageUsers || 0,
            )}
            {statCard(
              t("settings.connectors.identity.statResolvedCRM"),
              stats?.resolvedCrmContacts || 0,
            )}
          </div>

          {sections.map((section) => {
            const items = candidates.filter((candidate) => candidate.status === section.key);
            return (
              <div key={section.key}>
                <div
                  style={{
                    fontSize: "0.92rem",
                    fontWeight: 700,
                    color: "var(--color-text-primary)",
                  }}
                >
                  {section.title}
                </div>
                {items.length === 0 ? (
                  <div
                    style={{
                      marginTop: "10px",
                      fontSize: "0.78rem",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    {section.empty}
                  </div>
                ) : (
                  <div style={{ display: "grid", gap: "10px", marginTop: "12px" }}>
                    {items.map((candidate) => {
                      const identity = identities.find(
                        (item) => item.id === candidate.contactIdentityId,
                      );
                      const linkedHandle = identity?.handles.find(
                        (handle) =>
                          handle.handleType === candidate.handleType &&
                          handle.normalizedValue === candidate.normalizedValue,
                      );
                      return (
                        <div
                          key={candidate.id}
                          style={{
                            padding: "12px",
                            borderRadius: "10px",
                            border: "1px solid var(--color-border-subtle)",
                            background: "var(--color-bg-elevated)",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              gap: "12px",
                              alignItems: "flex-start",
                            }}
                          >
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                style={{
                                  fontSize: "0.84rem",
                                  fontWeight: 600,
                                  color: "var(--color-text-primary)",
                                }}
                              >
                                {identity?.displayName ||
                                  t("settings.connectors.identity.unknownIdentity")}{" "}
                                → {candidate.sourceLabel}
                              </div>
                              <div
                                style={{
                                  marginTop: "4px",
                                  fontSize: "0.76rem",
                                  color: "var(--color-text-secondary)",
                                }}
                              >
                                {candidate.displayValue}
                              </div>
                              <div
                                style={{
                                  marginTop: "4px",
                                  fontSize: "0.72rem",
                                  color: "var(--color-text-muted)",
                                }}
                              >
                                {t("settings.connectors.identity.confidence", {
                                  percent: Math.round(candidate.confidence * 100),
                                })}
                                {" · "}
                                {candidate.reasonCodes.join(" · ")}
                              </div>
                              {identity?.handles?.length ? (
                                <div
                                  style={{
                                    marginTop: "6px",
                                    fontSize: "0.72rem",
                                    color: "var(--color-text-muted)",
                                  }}
                                >
                                  {t("settings.connectors.identity.linked")}{" "}
                                  {identity.handles
                                    .map((handle) => handle.channelType || handle.handleType)
                                    .join(" · ")}
                                </div>
                              ) : null}
                            </div>
                            <div
                              style={{
                                display: "flex",
                                gap: "6px",
                                flexWrap: "wrap",
                                justifyContent: "flex-end",
                              }}
                            >
                              {section.key === "suggested" && (
                                <>
                                  <button
                                    className="settings-button small"
                                    onClick={() =>
                                      void runAction(candidate.id, () =>
                                        window.electronAPI.confirmIdentityLink(candidate.id),
                                      )
                                    }
                                    disabled={busyId === candidate.id}
                                  >
                                    {t("settings.connectors.identity.confirm")}
                                  </button>
                                  <button
                                    className="settings-button small danger"
                                    onClick={() =>
                                      void runAction(candidate.id, () =>
                                        window.electronAPI.rejectIdentityLink(candidate.id),
                                      )
                                    }
                                    disabled={busyId === candidate.id}
                                  >
                                    {t("settings.connectors.identity.reject")}
                                  </button>
                                </>
                              )}
                              {(section.key === "confirmed" || section.key === "auto_linked") &&
                                linkedHandle && (
                                  <button
                                    className="settings-button small danger"
                                    onClick={() =>
                                      void runAction(candidate.id, () =>
                                        window.electronAPI.unlinkIdentityHandle(linkedHandle.id),
                                      )
                                    }
                                    disabled={busyId === candidate.id}
                                  >
                                    {t("settings.connectors.identity.unlink")}
                                  </button>
                                )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
