import { useEffect, useState } from "react";
import type { ChannelUserData, ContextType } from "../../shared/types";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n/index";
import { useTranslation } from "../i18n/useTranslation";
import { PairingCodeDisplay } from "./PairingCodeDisplay";

/** Context grants are independent of the channel's open/configured-allowlist policy. */
export function GatewayContextAccessSettings({ channelId }: { channelId: string }) {
  const { t, language } = useTranslation();
  const [context, setContext] = useState<ContextType>("dm");
  const [users, setUsers] = useState<ChannelUserData[]>([]);
  const [code, setCode] = useState<{
    value: string;
    expiresAt: number;
    context: ContextType;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    setCode(undefined);
    setUsers([]);
    setError(undefined);
    window.electronAPI
      .getGatewayUsers(channelId)
      .then((value) => {
        if (active) setUsers(value);
      })
      .catch(() => {
        if (active)
          setError(
            translate(getLanguage(), "settings.security.gatewayContextAccess.couldNotLoadUsers"),
          );
      });
    return () => {
      active = false;
    };
  }, [channelId]);
  const generate = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const value = await window.electronAPI.generateGatewayPairing(
        channelId,
        "",
        undefined,
        context,
      );
      setCode({ value, expiresAt: Date.now() + 300_000, context });
    } catch {
      setError(
        translate(
          getLanguage(),
          "settings.security.gatewayContextAccess.couldNotGeneratePairingCode",
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  const changeGrant = async (user: ChannelUserData, grant: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      if (grant)
        await window.electronAPI.grantGatewayAccess(
          channelId,
          user.channelUserId,
          user.displayName,
          context,
        );
      else await window.electronAPI.revokeGatewayAccess(channelId, user.channelUserId, context);
      setUsers(await window.electronAPI.getGatewayUsers(channelId));
    } catch {
      setError(
        translate(getLanguage(), "settings.security.gatewayContextAccess.couldNotUpdateAccess"),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-section" lang={language}>
      <h4>{t("settings.security.gatewayContextAccess.accessByContext")}</h4>
      <p className="settings-description">
        {t("settings.security.gatewayContextAccess.description")}
      </p>
      <select
        aria-label={t("settings.security.gatewayContextAccess.accessContextLabel")}
        className="settings-select"
        value={context}
        disabled={busy}
        onChange={(event) => setContext(event.target.value as ContextType)}
      >
        <option value="dm">{t("settings.security.gatewayContextAccess.directMessages")}</option>
        <option value="group">{t("settings.security.gatewayContextAccess.groupChats")}</option>
      </select>
      {/* DM codes come from the channel's own pairing section; generating one here
          would void that code because only the newest code per context is kept. */}
      {context === "group" ? (
        <button className="button-secondary" disabled={busy} onClick={generate}>
          {t("settings.security.gatewayContextAccess.generateGroupPairingCode")}
        </button>
      ) : (
        <p className="settings-hint">
          {t("settings.security.gatewayContextAccess.generateDmHint")}
        </p>
      )}
      {context === "group" && code?.context === context && (
        <PairingCodeDisplay
          code={code.value}
          expiresAt={code.expiresAt}
          onRegenerate={generate}
          isRegenerating={busy}
        />
      )}
      {users
        .filter((user) => !user.channelUserId.startsWith("pending_"))
        .map((user) => {
          const granted = context === "dm" ? user.allowedDm : user.allowedGroup;
          return (
            <div className="user-item" key={user.id}>
              <span>
                {user.displayName} —{" "}
                {granted
                  ? t("settings.security.gatewayContextAccess.approved")
                  : t("settings.security.gatewayContextAccess.noApproval")}{" "}
                {t("settings.security.gatewayContextAccess.for")}{" "}
                {context === "dm"
                  ? t("settings.security.gatewayContextAccess.dms")
                  : t("settings.security.gatewayContextAccess.groups")}
              </span>
              <button
                className="button-small button-secondary"
                disabled={busy}
                onClick={() => changeGrant(user, !granted)}
              >
                {granted
                  ? t("settings.security.gatewayContextAccess.revoke")
                  : t("settings.security.gatewayContextAccess.approve")}{" "}
                {context === "dm"
                  ? t("settings.security.gatewayContextAccess.dms")
                  : t("settings.security.gatewayContextAccess.groupsCapitalized")}
              </button>
            </div>
          );
        })}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
