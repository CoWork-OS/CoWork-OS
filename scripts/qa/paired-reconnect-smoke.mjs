// node scripts/qa/drive-desktop.mjs scripts/qa/paired-reconnect-smoke.mjs --shots=/tmp/paired-reconnect
// Needs build:electron, build:react and build:daemon. The other computer is a real headless
// daemon on loopback that is switched off and on again.
import assert from "node:assert/strict";
import path from "node:path";
import { createPairedDaemon, pairDaemon } from "./paired-daemon.mjs";

const id = "qa-studio";
const name = "Studio PC";
const OFFLINE = "Offline, trying again";

export default async function run({ page, profile, shot, relaunch }) {
  const daemon = await createPairedDaemon({ dir: path.join(profile, "second-host") });
  const openDevices = async () => {
    await page.locator('.sidebar-rail button[aria-label="More"]').click();
    await page.getByRole("menuitem", { name: "Devices", exact: true }).click();
  };
  const card = () => page.locator(".dp-device-card", { hasText: name });
  const shows = (label) =>
    card().locator(".dp-device-status", { hasText: label }).waitFor({ timeout: 45_000 });
  const shotOfCard = async (file) => {
    await card().scrollIntoViewIfNeeded();
    await shot(file);
  };
  const pair = async (token) => {
    await pairDaemon(page, { id, name, url: daemon.url, token });
    return page.evaluate((deviceId) => window.electronAPI.connectDevice(deviceId), id);
  };

  try {
    await daemon.start();
    assert.ok((await pair(daemon.token)).ok);
    await openDevices();
    await shows("Connected");

    // Pulled plug: quiet wording, no error, and back without a click.
    await daemon.stop({ crash: true });
    await shows(OFFLINE);
    assert.equal(await card().getByRole("button", { name: "Stop trying" }).count(), 1);
    await shotOfCard("offline");
    await daemon.start();
    await shows("Connected");
    await shotOfCard("back");

    // The app starts while the computer is off, and still finds it later.
    await daemon.stop();
    ({ page } = await relaunch());
    await openDevices();
    await shows(OFFLINE);
    await daemon.start();
    await shows("Connected");

    // Stopped by the person: it stays disconnected although the computer is there.
    await daemon.stop();
    await shows(OFFLINE);
    await card().getByRole("button", { name: "Stop trying" }).click();
    await shows("Saved");
    await daemon.start();
    await page.evaluate(() => window.electronAPI.retryDeviceConnections());
    await page.waitForTimeout(8000);
    await shows("Saved");

    // A refused token is not tried again, and the card says what to do.
    const refused = await pair("not-the-token");
    assert.equal(refused.ok, false);
    await shows("Needs attention");
    await card().getByText(/did not accept the saved token/).waitFor();
    await shotOfCard("refused-token");
    assert.ok((await pair(daemon.token)).ok);
    await shows("Connected");
  } finally {
    await daemon.stop();
  }
}
