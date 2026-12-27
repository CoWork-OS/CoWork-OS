import type { ChannelStatus } from "../../shared/types";
import type { CatalogStringKey, Translator } from "../i18n/catalog";

const statusKeys = {
  connected: "settings.channels.common.rawStatus.connected",
  connecting: "settings.channels.common.rawStatus.connecting",
  disconnected: "settings.channels.common.rawStatus.disconnected",
  error: "settings.channels.common.rawStatus.error",
} satisfies Record<ChannelStatus, CatalogStringKey>;

export function channelStatusLabel(t: Translator, status: ChannelStatus): string {
  return Object.hasOwn(statusKeys, status) ? t(statusKeys[status]) : status;
}
