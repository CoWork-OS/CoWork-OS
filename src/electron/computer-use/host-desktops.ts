import type { AgentRole } from "../../shared/types";
import { createLogger } from "../utils/logger";
import { getSafeStorage } from "../utils/safe-storage";
import {
  BotDesktopManager,
  findBotDesktopResources,
  pngSize,
  type BotDesktopDeps,
} from "./bot-desktop-manager";
import { BotTaskRecordings } from "./bot-task-recordings";
import { computerScreens } from "./computer-screens";
import { ComputerViewService, type EncodedFrame } from "./computer-view-service";

const log = createLogger("HostDesktops");

/** A stuck container engine must not hold up the rest of a shutdown, which closes storage. */
const STOP_WAIT_MS = 8_000;

/** What a host needs to know about its bots to place their desktops. */
export interface DesktopRoleSource {
  getAgentRoleById?: (
    id: string,
  ) => Pick<AgentRole, "desktopHost" | "desktopGroup" | "desktopNetwork"> | null | undefined;
  getActiveAgentRoles?: () => Array<Pick<AgentRole, "desktopHost">>;
}

/** The desktop settings every host shares: the desktop app, headless Electron and the daemon. */
export function botDesktopDeps(roles: DesktopRoleSource, dataDir: () => string): BotDesktopDeps {
  return {
    dataDir,
    resourcesDir: findBotDesktopResources,
    desktopHostFor: (botId) => roles.getAgentRoleById?.(botId)?.desktopHost,
    desktopGroupFor: (botId) => roles.getAgentRoleById?.(botId)?.desktopGroup,
    desktopNetworkFor: (botId) => roles.getAgentRoleById?.(botId)?.desktopNetwork,
    desktopHosts: () =>
      (roles.getActiveAgentRoles?.() ?? [])
        .map((role) => role.desktopHost)
        .filter((host): host is string => typeof host === "string" && host.length > 0),
    hostUid: process.getuid?.(),
  };
}

/**
 * Whether a person is using a desktop, or one screen of it: neither is closed as idle then. A
 * sub-agent's screen also stays while it is held, since another sub-agent could be given it.
 */
export function isDesktopInUse(key: string): boolean {
  return (
    computerScreens.isOpen(key) ||
    (key.includes("#") && ComputerViewService.getInstance().isScreenHeld(key))
  );
}

/** Taught tasks, sealed with the host's safe storage when it can encrypt. */
export function configureTaughtTasks(dataDir: () => string): BotTaskRecordings {
  return BotTaskRecordings.configure({
    dataDir,
    cipher: () => {
      const storage = getSafeStorage();
      return storage?.isEncryptionAvailable()
        ? {
            encrypt: (plain) => storage.encryptString(plain.toString("utf8")),
            decrypt: (sealed) => Buffer.from(storage.decryptString(sealed), "utf8"),
          }
        : null;
    },
  });
}

/** A frame as the PNG it is: outside Electron there is no nativeImage to scale it with. */
export function encodePngFrame(png: Buffer): EncodedFrame | null {
  const { width, height } = pngSize(png);
  if (!width || !height) return null;
  return { dataUrl: `data:image/png;base64,${png.toString("base64")}`, width, height };
}

/**
 * Gives a host without the desktop app (the Node daemon) its bots' desktops: bots can use them,
 * and desktops a crash left running are stopped. Call `stop` once no task can use one any more.
 */
export function startHostDesktops(options: {
  roles: DesktopRoleSource;
  dataDir: () => string;
  /** Overrides for tests and for hosts that show viewers. */
  deps?: Partial<BotDesktopDeps>;
  stopWaitMs?: number;
}): { desktops: BotDesktopManager; stop: () => Promise<void> } {
  const desktops = BotDesktopManager.configure({
    ...botDesktopDeps(options.roles, options.dataDir),
    ...options.deps,
  });
  configureTaughtTasks(options.dataDir);
  const cleanup = desktops
    .stopLeftovers()
    .catch((error) => log.warn("Could not stop leftover bot desktops:", error));
  return {
    desktops,
    stop: async () => {
      desktops.dispose();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finished = await Promise.race([
        cleanup.then(() => desktops.stopAll()).then(() => true),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), options.stopWaitMs ?? STOP_WAIT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      if (!finished) log.warn("Bot desktops are still stopping; the next start stops the rest.");
    },
  };
}
