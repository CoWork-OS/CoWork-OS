import { Bell, Laptop, Monitor, Sparkles } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";

export function RemoteDeviceControlVisual() {
  const { t, language } = useTranslation();
  return (
    <section className="remote-device-visual" aria-label={t("devices.visual.aria")} lang={language}>
      <div className="remote-device-visual-hero" aria-hidden="true">
        <div className="remote-device-laptop">
          <div className="remote-device-laptop-screen">
            <span />
            <span />
            <span />
          </div>
          <div className="remote-device-laptop-base" />
        </div>
        <div className="remote-device-connection-dots">
          <span />
          <span />
          <span />
        </div>
        <div className="remote-device-node">
          <Monitor size={26} strokeWidth={1.7} />
        </div>
      </div>

      <div className="remote-device-visual-body">
        <h3>{t("devices.visual.title")}</h3>
        <p>{t("devices.visual.subtitle")}</p>

        <div className="remote-device-visual-points">
          <div className="remote-device-visual-point">
            <Laptop size={18} strokeWidth={1.8} />
            <div>
              <strong>{t("devices.visual.pickUpTitle")}</strong>
              <span>{t("devices.visual.pickUpHint")}</span>
            </div>
          </div>
          <div className="remote-device-visual-point">
            <Bell size={18} strokeWidth={1.8} />
            <div>
              <strong>{t("devices.visual.loopTitle")}</strong>
              <span>{t("devices.visual.loopHint")}</span>
            </div>
          </div>
          <div className="remote-device-visual-point">
            <Sparkles size={18} strokeWidth={1.8} />
            <div>
              <strong>{t("devices.visual.remoteTitle")}</strong>
              <span>{t("devices.visual.remoteHint")}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
