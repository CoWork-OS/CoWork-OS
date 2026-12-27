import { Laptop, Server } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import type { TeamDevice } from "../../utils/team-view";

export function TeamDeviceCard({
  device,
  onOpen,
}: {
  device: TeamDevice;
  onOpen: (deviceId: string) => void;
}) {
  const { t, language } = useTranslation();
  const activityLine =
    device.running === 0 && device.waiting === 0
      ? t("team.deviceCard.nothingRunning")
      : [
          device.running > 0
            ? device.running === 1
              ? t("team.deviceCard.running.one", { count: 1 })
              : t("team.deviceCard.running.many", { count: device.running })
            : "",
          device.waiting > 0
            ? device.waiting === 1
              ? t("team.deviceCard.waiting.one", { count: 1 })
              : t("team.deviceCard.waiting.many", { count: device.waiting })
            : "",
        ]
          .filter(Boolean)
          .join(" · ");
  const content = (
    <>
      <span className="team-view-device-head">
        {device.local ? (
          <Laptop size={18} aria-hidden="true" />
        ) : (
          <Server size={18} aria-hidden="true" />
        )}
        <span className="team-view-device-name">{device.name}</span>
        <span className="team-view-device-status">
          <span className="team-view-dot" aria-hidden="true" />
          {device.statusLabel}
        </span>
      </span>
      <span className="team-view-device-line">{activityLine}</span>
    </>
  );
  const className = `team-view-device${device.online ? "" : " offline"}`;
  return device.local ? (
    <div className={className} lang={language}>
      {content}
    </div>
  ) : (
    <button type="button" className={className} lang={language} onClick={() => onOpen(device.id)}>
      {content}
    </button>
  );
}
