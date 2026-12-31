import { Workspace } from "../../../shared/types";
import { AgentDaemon } from "../daemon";
import { GoogleWorkspaceSettingsManager } from "../../settings/google-workspace-manager";
import { googleCalendarRequest } from "../../utils/google-calendar-api";
import {
  createIntegrationEffectGuard,
  googleWorkspaceAuthConfig,
  googleWorkspacePolicyFingerprint,
  googleWorkspaceScopeReady,
  integrationEffectRequestDigest,
  integrationEffectReview,
} from "./integration-effect-guard";

type CalendarAction =
  | "list_calendars"
  | "list_events"
  | "get_event"
  | "create_event"
  | "update_event"
  | "delete_event";

interface GoogleCalendarActionInput {
  action: CalendarAction;
  calendar_id?: string;
  event_id?: string;
  query?: string;
  time_min?: string;
  time_max?: string;
  max_results?: number;
  page_token?: string;
  single_events?: boolean;
  order_by?: "startTime" | "updated";
  summary?: string;
  description?: string;
  location?: string;
  start?: CalendarTimeInput;
  end?: CalendarTimeInput;
  attendees?: Array<string | { email: string }>;
  time_zone?: string;
  payload?: Record<string, Any>;
}

function buildAttendees(
  attendees?: Array<string | { email: string }>,
): Array<{ email: string }> | undefined {
  if (!attendees || attendees.length === 0) return undefined;
  return attendees
    .map((attendee) => {
      if (typeof attendee === "string") {
        return { email: attendee };
      }
      return { email: attendee.email };
    })
    .filter((attendee) => attendee.email);
}

type CalendarTimeInput = string | { dateTime?: string; date?: string; timeZone?: string };

/** `2026-12-31` is an all-day date, which Google refuses in `dateTime`. */
function buildEventTime(
  value: CalendarTimeInput,
  timeZone: string | undefined,
  isUpdate: boolean,
): Record<string, Any> {
  const text = typeof value === "string" ? value.trim() : undefined;
  const time: Record<string, Any> =
    typeof value !== "string"
      ? { ...value }
      : /^\d{4}-\d{2}-\d{2}$/.test(text!)
        ? { date: text }
        : { dateTime: text };
  if (time.dateTime) time.timeZone ||= timeZone;
  // An update keeps what it does not name, and an event cannot have both a date and a time.
  if (isUpdate && time.date && !time.dateTime) time.dateTime = null;
  if (isUpdate && time.dateTime && !time.date) time.date = null;
  return time;
}

function buildEventPayload(
  input: GoogleCalendarActionInput,
  action: "create_event" | "update_event",
): Record<string, Any> {
  if (input.payload) {
    return input.payload;
  }

  const isUpdate = action === "update_event";
  if (!isUpdate && (!input.summary || !input.start || !input.end)) {
    throw new Error("Missing summary/start/end for calendar event");
  }

  const event: Record<string, Any> = {};
  if (input.summary) event.summary = input.summary;
  if (input.description) event.description = input.description;
  if (input.location) event.location = input.location;
  if (input.start) event.start = buildEventTime(input.start, input.time_zone, isUpdate);
  if (input.end) event.end = buildEventTime(input.end, input.time_zone, isUpdate);

  const attendees = buildAttendees(input.attendees);
  if (attendees) {
    event.attendees = attendees;
  }

  if (Object.keys(event).length === 0) {
    throw new Error("Nothing to update: give at least one event field to change");
  }
  return event;
}

export class GoogleCalendarTools {
  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {}

  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  static isEnabled(): boolean {
    const settings = GoogleWorkspaceSettingsManager.loadSettings();
    return googleWorkspaceScopeReady(settings, "workspace", "workspace");
  }

  private formatAuthError(error: unknown): string | null {
    const message = String((error as Any)?.message ?? "");
    const status = (error as Any)?.status;
    if (status === 401) {
      return "Google Workspace authorization failed (401). Reconnect in Settings > Integrations > Google Workspace.";
    }
    if (
      /token refresh failed|refresh token not configured|access token not configured|access token expired/i.test(
        message,
      )
    ) {
      return `Google Workspace authorization error: ${message}`;
    }
    return null;
  }

  private async requireApproval(summary: string, details: Record<string, unknown>): Promise<void> {
    const approved = await this.daemon.requestApproval(
      this.taskId,
      "external_service",
      summary,
      details,
    );

    if (!approved) {
      throw new Error("User denied Google Calendar action");
    }
  }

  private createEffectGuard(
    initialSettings: ReturnType<typeof GoogleWorkspaceSettingsManager.loadSettings>,
    input: GoogleCalendarActionInput,
    details: Record<string, unknown>,
  ) {
    return createIntegrationEffectGuard({
      daemon: this.daemon,
      taskId: this.taskId,
      workspace: this.workspace,
      getWorkspace: () => this.workspace,
      toolName: "calendar_action",
      toolInput: input,
      approvalDetails: details,
      initialSettings,
      loadSettings: () => GoogleWorkspaceSettingsManager.loadSettings(),
      settingsEnabled: (current) => googleWorkspaceScopeReady(current, "workspace", "workspace"),
      settingsFingerprint: googleWorkspacePolicyFingerprint,
      authConfig: googleWorkspaceAuthConfig,
      errorPrefix: "Google Calendar action",
    });
  }

  async executeAction(input: GoogleCalendarActionInput): Promise<Any> {
    const settings = GoogleWorkspaceSettingsManager.loadSettings();
    if (!settings.enabled) {
      throw new Error(
        "Google Workspace integration is disabled. Enable it in Settings > Integrations > Google Workspace.",
      );
    }

    const action = input.action;
    if (!action) {
      throw new Error('Missing required "action" parameter');
    }

    const calendarId = input.calendar_id || "primary";
    let result;

    try {
      switch (action) {
        case "list_calendars": {
          result = await googleCalendarRequest(settings, {
            method: "GET",
            path: "/users/me/calendarList",
            query: {
              maxResults: input.max_results,
              pageToken: input.page_token,
            },
          });
          break;
        }
        case "list_events": {
          result = await googleCalendarRequest(settings, {
            method: "GET",
            path: `/calendars/${encodeURIComponent(calendarId)}/events`,
            query: {
              q: input.query,
              timeMin: input.time_min,
              timeMax: input.time_max,
              maxResults: input.max_results,
              pageToken: input.page_token,
              singleEvents: input.single_events ?? true,
              orderBy: input.order_by,
            },
          });
          break;
        }
        case "get_event": {
          if (!input.event_id) throw new Error("Missing event_id for get_event");
          result = await googleCalendarRequest(settings, {
            method: "GET",
            path: `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(input.event_id)}`,
          });
          break;
        }
        case "create_event": {
          const eventPayload = structuredClone(buildEventPayload(input, action));
          const method = "POST";
          const requestPath = `/calendars/${encodeURIComponent(calendarId)}/events`;
          const details = integrationEffectReview("calendar_action", input, action, {
            reviewedEffect: {
              version: 1,
              provider: "google_calendar",
              operation: action,
              calendarId,
              event: eventPayload,
              request: {
                method,
                path: requestPath,
                sha256: integrationEffectRequestDigest(method, requestPath, eventPayload),
              },
            },
          });
          await this.requireApproval("Create a Google Calendar event", details);
          const beforeSend = await this.createEffectGuard(settings, input, details);
          result = await googleCalendarRequest(settings, {
            method,
            path: requestPath,
            body: eventPayload,
            beforeSend,
          });
          break;
        }
        case "update_event": {
          if (!input.event_id) throw new Error("Missing event_id for update_event");
          const updatePayload = structuredClone(buildEventPayload(input, action));
          const method = "PATCH";
          const requestPath = `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(input.event_id)}`;
          const details = integrationEffectReview("calendar_action", input, action, {
            reviewedEffect: {
              version: 1,
              provider: "google_calendar",
              operation: action,
              calendarId,
              eventId: input.event_id,
              event: updatePayload,
              request: {
                method,
                path: requestPath,
                sha256: integrationEffectRequestDigest(method, requestPath, updatePayload),
              },
            },
          });
          await this.requireApproval("Update a Google Calendar event", details);
          const beforeSend = await this.createEffectGuard(settings, input, details);
          result = await googleCalendarRequest(settings, {
            method,
            path: requestPath,
            body: updatePayload,
            beforeSend,
          });
          break;
        }
        case "delete_event": {
          if (!input.event_id) throw new Error("Missing event_id for delete_event");
          const method = "DELETE";
          const requestPath = `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(input.event_id)}`;
          const initialEvent = await googleCalendarRequest(settings, {
            method: "GET",
            path: requestPath,
          });
          const reviewedEvent = initialEvent.data ?? {};
          const eventRevisionSha256 = integrationEffectRequestDigest(
            "GET",
            requestPath,
            reviewedEvent,
          );
          const details = integrationEffectReview("calendar_action", input, action, {
            reviewedEffect: {
              version: 1,
              provider: "google_calendar",
              operation: action,
              calendarId,
              eventId: input.event_id,
              previousEvent: reviewedEvent,
              eventRevisionSha256,
              request: {
                method,
                path: requestPath,
                sha256: integrationEffectRequestDigest(method, requestPath, undefined),
              },
            },
          });
          await this.requireApproval("Delete a Google Calendar event", details);
          const beforeSend = await this.createEffectGuard(settings, input, details);
          result = await googleCalendarRequest(settings, {
            method,
            path: requestPath,
            beforeSend: async () => {
              await beforeSend();
              const currentEvent = await googleCalendarRequest(settings, {
                method: "GET",
                path: requestPath,
              });
              const currentRevisionSha256 = integrationEffectRequestDigest(
                "GET",
                requestPath,
                currentEvent.data ?? {},
              );
              if (currentRevisionSha256 !== eventRevisionSha256) {
                throw new Error(
                  "Calendar event changed after review; approve its current revision before deleting",
                );
              }
              await beforeSend();
            },
          });
          break;
        }
        default:
          throw new Error(`Unsupported action: ${action}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const authMessage = this.formatAuthError(error);
      const finalMessage = authMessage ?? message;
      this.daemon.logEvent(this.taskId, "tool_error", {
        tool: "calendar_action",
        action,
        message: finalMessage,
        status: (error as Any)?.status,
      });
      if (authMessage) {
        throw new Error(authMessage);
      }
      if (error instanceof Error) {
        throw error;
      }
      throw new Error(message);
    }

    this.daemon.logEvent(this.taskId, "tool_result", {
      tool: "calendar_action",
      action,
      status: result?.status,
      hasData: result?.data ? true : false,
    });

    return {
      success: true,
      action,
      status: result?.status,
      data: result?.data,
      raw: result?.raw,
    };
  }
}
