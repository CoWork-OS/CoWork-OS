import { realpath } from "node:fs/promises";
import { ipcMain, nativeImage, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { findInstalledApp } from "../computer-use/installed-app";
import { IPC_CHANNELS } from "../../shared/types";

const RequestSchema = z
  .object({ bundleId: z.string().max(255).optional(), name: z.string().max(80).optional() })
  .strict();

const ICON_SIZE = { width: 64, height: 64 };
const ICON_TIMEOUT_MS = 2000;
const MAX_CACHED_ICONS = 100;
const icons = new Map<string, string>();

/**
 * The Quick Look thumbnail of an app is its icon. `app.getFileIcon` is no fallback: it draws the
 * same generic icon for every app on macOS.
 */
async function drawIcon(appPath: string): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    // Safari in /Applications is a link into a system volume, and a link has no icon of its own.
    const target = await realpath(appPath);
    const image = await Promise.race([
      nativeImage.createThumbnailFromPath(target, ICON_SIZE),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ICON_TIMEOUT_MS);
      }),
    ]);
    return image && !image.isEmpty() ? image.toDataURL() : null;
  } catch {
    // The card keeps its plain window icon.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The icon of an app an approval card is about, as a data URL; null when it has none to show. */
export async function readAppIcon(raw: unknown): Promise<string | null> {
  const parsed = RequestSchema.safeParse(raw);
  if (!parsed.success) return null;
  const appPath = await findInstalledApp(parsed.data);
  if (!appPath) return null;
  const known = icons.get(appPath);
  if (known) return known;
  const icon = await drawIcon(appPath);
  if (icon) {
    if (icons.size >= MAX_CACHED_ICONS) icons.clear();
    icons.set(appPath, icon);
  }
  return icon;
}

export function setupAppIconHandlers(deps: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void;
}): void {
  ipcMain.handle(IPC_CHANNELS.COMPUTER_USE_APP_ICON, async (event, raw: unknown) => {
    deps.assertTrustedSender(event);
    return readAppIcon(raw);
  });
}
