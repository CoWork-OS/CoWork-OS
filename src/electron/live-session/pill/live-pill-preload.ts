/**
 * Preload for the live pill. It exposes no API: it receives one MessagePort from the main
 * process and hands it to the pill page, which then talks to main only through that port. The
 * port carries audio, the pill's state and button ids; no API key, and no network access.
 *
 * Runs sandboxed, where only "electron" can be required, so the channel and page constants
 * are written out here; the tests keep them equal to IPC_CHANNELS.LIVE_PILL_PORT,
 * LIVE_PILL_URL and LIVE_PILL_PORT_MESSAGE.
 */
import { ipcRenderer } from "electron";
import type { IPC_CHANNELS } from "../../../shared/types";

const PORT_CHANNEL: (typeof IPC_CHANNELS)["LIVE_PILL_PORT"] = "liveSession:pillPort";
const PILL_URL = "file:///cowork-live-pill/pill.html";
const PORT_MESSAGE = "cowork-live-pill:port";

let delivered = false;

ipcRenderer.on(PORT_CHANNEL, (event) => {
  const port = event.ports[0];
  // Only the pill page gets it, and only once.
  if (delivered || !port || event.ports.length !== 1 || window.location.href !== PILL_URL) return;
  delivered = true;
  const deliver = () => window.postMessage({ type: PORT_MESSAGE }, "*", [port]);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", deliver, { once: true });
  } else {
    deliver();
  }
});
