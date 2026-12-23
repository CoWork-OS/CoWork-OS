import { MCPClientManager } from "../mcp/client/MCPClientManager";
import { mcpReadReviewRoute } from "../mcp/configuration-authority";
import { connectorPauseStore } from "../mcp/connector-pause";
import { buildIncidentCoverage, coverageWindow } from "../mcp/incident-coverage";
import { MCPSettingsManager } from "../mcp/settings";
import { NotionSettingsManager } from "../settings/notion-manager";
import { BoxSettingsManager } from "../settings/box-manager";
import { DropboxSettingsManager } from "../settings/dropbox-manager";
import { OneDriveSettingsManager } from "../settings/onedrive-manager";
import { SharePointSettingsManager } from "../settings/sharepoint-manager";
import { GoogleWorkspaceSettingsManager } from "../settings/google-workspace-manager";
import { NOTION_API_BASE } from "../utils/notion-api";
import { BOX_API_BASE, BOX_UPLOAD_BASE } from "../utils/box-api";
import { DROPBOX_API_BASE, DROPBOX_CONTENT_BASE } from "../utils/dropbox-api";
import { ONEDRIVE_API_BASE } from "../utils/onedrive-api";
import { SHAREPOINT_API_BASE } from "../utils/sharepoint-api";
import { GOOGLE_CALENDAR_API_BASE } from "../utils/google-calendar-api";
import { GOOGLE_DRIVE_API_BASE } from "../utils/google-workspace-api";
import { GMAIL_API_BASE } from "../utils/gmail-api";

export async function getIncidentCoverage(workspaceId: string) {
  const client = MCPClientManager.getInstance();
  const status = new Map(client.getStatus().map((s) => [s.id, s]));
  const servers = MCPSettingsManager.loadSettings().servers.map((config) => ({
    config,
    live: status.get(config.id),
    current: client.hasConnectedServerRoute(config.id, mcpReadReviewRoute(config)),
  }));
  const google = GoogleWorkspaceSettingsManager.loadSettings().enabled;
  const natives = [
    {
      name: "Notion",
      tool: "notion_action",
      enabled: NotionSettingsManager.loadSettings().enabled,
      bases: [NOTION_API_BASE],
    },
    {
      name: "Box",
      tool: "box_action",
      enabled: BoxSettingsManager.loadSettings().enabled,
      bases: [BOX_API_BASE, BOX_UPLOAD_BASE],
    },
    {
      name: "Dropbox",
      tool: "dropbox_action",
      enabled: DropboxSettingsManager.loadSettings().enabled,
      bases: [DROPBOX_API_BASE, DROPBOX_CONTENT_BASE],
    },
    {
      name: "OneDrive",
      tool: "onedrive_action",
      enabled: OneDriveSettingsManager.loadSettings().enabled,
      bases: [ONEDRIVE_API_BASE],
    },
    {
      name: "SharePoint",
      tool: "sharepoint_action",
      enabled: SharePointSettingsManager.loadSettings().enabled,
      bases: [SHAREPOINT_API_BASE],
    },
    { name: "Gmail", tool: "gmail_action", enabled: google, bases: [GMAIL_API_BASE] },
    {
      name: "Google Calendar",
      tool: "calendar_action",
      enabled: google,
      bases: [GOOGLE_CALENDAR_API_BASE],
    },
    {
      name: "Google Drive",
      tool: "google_drive_action",
      enabled: google,
      bases: [GOOGLE_DRIVE_API_BASE],
    },
  ];
  const now = Date.now();
  return buildIncidentCoverage(
    workspaceId,
    now,
    await connectorPauseStore().coverageFacts(workspaceId, now - coverageWindow, now),
    servers,
    natives,
  );
}
