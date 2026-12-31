import {
  CONNECTOR_SCREEN_EXTENSION,
  CONNECTOR_SCREEN_MIME_TYPE,
} from "../../../shared/connector-screens";
import type { MCPServerConfig } from "../types";

/**
 * Whether this process has a window that can draw connector screens. The desktop app says so at
 * startup; the daemon and the CLI never do, so servers give them text-only tools.
 */
let drawable = false;

export function setConnectorScreensDrawable(value: boolean): void {
  drawable = value;
}

export function connectorScreensOn(config: Pick<MCPServerConfig, "showScreens">): boolean {
  return drawable && config.showScreens !== false;
}

/** The part of the client's capabilities that offers screens; empty when they can't be drawn. */
export function screenCapabilities(
  config: Pick<MCPServerConfig, "showScreens">,
): Record<string, unknown> {
  return connectorScreensOn(config)
    ? {
        extensions: {
          [CONNECTOR_SCREEN_EXTENSION]: { mimeTypes: [CONNECTOR_SCREEN_MIME_TYPE] },
        },
      }
    : {};
}
