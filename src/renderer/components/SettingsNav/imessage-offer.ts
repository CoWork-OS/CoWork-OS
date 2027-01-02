import { useEffect, useState } from "react";

import type { SettingsPage } from "./settings-pages";

/**
 * Whether CoWork OS runs on a Mac. In a browser session that is the computer that runs CoWork OS,
 * not the one with the browser.
 */
export function hostIsMac(): boolean {
  const platform = typeof window === "undefined" ? undefined : window.electronAPI?.getPlatform?.();
  if (platform) return platform === "darwin";
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
}

/** iMessage needs a Mac. Elsewhere it shows only while a channel exists, so it can be removed. */
export function offersImessage(
  isMac: boolean,
  channels: ReadonlyArray<{ type: string }> | null,
): boolean {
  return isMac || (channels ?? []).some((channel) => channel.type === "imessage");
}

/** `offersImessage` for this host. False on other systems until the saved channels are read. */
export function useOffersImessage(): boolean {
  const [offered, setOffered] = useState(hostIsMac);
  useEffect(() => {
    if (offered || !window.electronAPI?.getGatewayChannels) return;
    let current = true;
    window.electronAPI
      .getGatewayChannels()
      .then((channels) => current && setOffered(offersImessage(false, channels)))
      // Without the list there is nothing to remove either.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [offered]);
  return offered;
}

/** The page without the iMessage tab where iMessage is not offered. */
export function withOfferedTabs(page: SettingsPage, imessageOffered: boolean): SettingsPage {
  if (imessageOffered || !page.tabs.some((tab) => tab.target.sub === "imessage")) return page;
  return { ...page, tabs: page.tabs.filter((tab) => tab.target.sub !== "imessage") };
}
