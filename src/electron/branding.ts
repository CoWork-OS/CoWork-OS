import fs from "fs";
import path from "path";
import { app, nativeImage, type NativeImage } from "electron";
import {
  MAC_SAFE_STORAGE_MIGRATION_WORKER_FLAG,
  LEGACY_MAC_SAFE_STORAGE_APP_NAME,
} from "./utils/mac-safe-storage-identity";

export const APP_DISPLAY_NAME = "CoWork OS";
export const APP_BUNDLE_ID = "com.cowork-os.app";
export { LEGACY_MAC_SAFE_STORAGE_APP_NAME, MAC_SAFE_STORAGE_MIGRATION_WORKER_FLAG };

export function getApplicationInternalName(argv: string[] = process.argv): string {
  const migrationWorkerIndex = argv.indexOf(MAC_SAFE_STORAGE_MIGRATION_WORKER_FLAG);
  if (migrationWorkerIndex < 0) return APP_DISPLAY_NAME;

  const requestedLegacyName = argv[migrationWorkerIndex + 1]?.trim();
  return requestedLegacyName || LEGACY_MAC_SAFE_STORAGE_APP_NAME;
}

const LIGHT_ICON = "build/icon-light.png";

function iconCandidates(): string[] {
  if (process.platform === "win32") {
    return ["build/icon.ico", "build/icon.png"];
  }
  return ["build/icon.png", "build/icon.icns"];
}

function appResourceRoots(): string[] {
  const roots = [app.getAppPath()];
  if (process.resourcesPath) {
    roots.push(process.resourcesPath);
  }
  return [...new Set(roots.map((root) => path.resolve(root)))];
}

export function applyApplicationIdentity(): void {
  // macOS safeStorage uses Electron's internal app name for its Keychain
  // service. Development and packaged builds share the same user-data store,
  // so they must also use the same name to read the same encrypted settings.
  app.setName(getApplicationInternalName());
  if (process.platform === "win32") {
    app.setAppUserModelId(APP_BUNDLE_ID);
  }
}

export type IconTheme = "light" | "dark";

/** The dark tile is the default; `light` picks the light one where it exists. */
export function getDesktopIconPath(theme: IconTheme = "dark"): string | undefined {
  const candidates = theme === "light" ? [LIGHT_ICON, ...iconCandidates()] : iconCandidates();
  for (const root of appResourceRoots()) {
    for (const candidate of candidates) {
      const resolved = path.join(root, candidate);
      if (fs.existsSync(resolved)) {
        return resolved;
      }
    }
  }
  return undefined;
}

/**
 * Whether the running Mac bundle carries the icon catalog. macOS then switches the Dock icon
 * between light, dark and tinted itself, and setting a Dock image would pin one of them.
 */
export function bundleSwitchesIconAppearance(): boolean {
  return (
    process.platform === "darwin" &&
    Boolean(process.resourcesPath) &&
    fs.existsSync(path.join(process.resourcesPath, "Assets.car"))
  );
}

export function getDesktopIconImage(theme: IconTheme = "dark"): NativeImage | undefined {
  const iconPath = getDesktopIconPath(theme);
  if (!iconPath) {
    return undefined;
  }

  const icon = nativeImage.createFromPath(iconPath);
  return icon.isEmpty() ? undefined : icon;
}

/** The leopard silhouette; trayTemplate@2x.png next to it loads with it. */
const TRAY_TEMPLATE_ICON = path.join("assets", "tray", "trayTemplate.png");
const TRAY_ICON_POINTS = 16;

function getTrayTemplateIconImage(): NativeImage | undefined {
  for (const root of appResourceRoots()) {
    const resolved = path.join(root, TRAY_TEMPLATE_ICON);
    if (!fs.existsSync(resolved)) continue;
    const icon = nativeImage.createFromPath(resolved);
    if (icon.isEmpty()) continue;
    icon.setTemplateImage(true);
    return icon;
  }
  return undefined;
}

/**
 * The leopard icon for the menu bar / notification area. macOS gets the
 * monochrome template so the menu bar can tint it for light and dark bars;
 * Windows gets the color app icon at tray size.
 */
export function getTrayIconImage(platform: NodeJS.Platform = process.platform): NativeImage {
  if (platform === "darwin") {
    const template = getTrayTemplateIconImage();
    if (template) return template;
  }

  const tray = nativeImage.createEmpty();
  const appIcon = getDesktopIconImage();
  if (!appIcon) return tray;
  for (const scaleFactor of [1, 2]) {
    const size = TRAY_ICON_POINTS * scaleFactor;
    tray.addRepresentation({
      scaleFactor,
      buffer: appIcon.resize({ width: size, height: size, quality: "best" }).toPNG(),
    });
  }
  return tray;
}
