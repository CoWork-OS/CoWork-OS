import type {
  ConnectorScreenEventPayload,
  ConnectorScreenView,
} from "../../../shared/connector-screens";
import type { TaskEvent } from "../../../shared/types";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";

export interface ShownConnectorScreen {
  screenId: string;
  serverName: string;
  title: string;
  /** Position of the event that made it. */
  eventIndex: number;
  /** A later call in the same turn showed the same page again, so this one is one line. */
  superseded: boolean;
}

/** The screens connectors showed in the conversation, oldest first. */
export function collectConnectorScreens(events: readonly TaskEvent[]): ShownConnectorScreen[] {
  const screens: ShownConnectorScreen[] = [];
  const seen = new Set<string>();
  let newestOfPage = new Map<string, ShownConnectorScreen>();
  events.forEach((event, eventIndex) => {
    const type = getEffectiveTaskEventType(event);
    if (type === "user_message") newestOfPage = new Map();
    if (type !== "connector_screen_created") return;
    const payload = event.payload as Partial<ConnectorScreenEventPayload> | undefined;
    if (typeof payload?.screenId !== "string" || seen.has(payload.screenId)) return;
    seen.add(payload.screenId);
    const page = `${payload.serverId} ${payload.resourceUri}`;
    const earlier = newestOfPage.get(page);
    if (earlier) earlier.superseded = true;
    const screen: ShownConnectorScreen = {
      screenId: payload.screenId,
      serverName: String(payload.serverName ?? "Connector"),
      title: String(payload.title ?? "Screen"),
      eventIndex,
      superseded: false,
    };
    newestOfPage.set(page, screen);
    screens.push(screen);
  });
  return screens;
}

/** The app's words under a screen: what it is good for here, and what it can reach. */
export function connectorScreenStatus(
  view: Pick<ConnectorScreenView, "own" | "hosts">,
  connected: boolean,
): string {
  if (!view.own) return "View only in this copy";
  if (!connected) return "The connector is off, so buttons may not work";
  const [first, ...rest] = view.hosts;
  if (!first) return "No internet access";
  return rest.length === 0 ? `Can reach ${first}` : `Can reach ${first} and ${rest.length} more`;
}
