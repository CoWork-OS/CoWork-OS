import { ModalDialog } from "./ModalDialog";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { ConnectorSetupModal, ConnectorProvider } from "./ConnectorSetupModal";
import { ConnectorEnvModal, ConnectorEnvField } from "./ConnectorEnvModal";
import { otherSalesforceConnections } from "./salesforce-task";
import { ConnectorProfileView } from "./ConnectorProfileView";
import { NotionSettings } from "./NotionSettings";
import { BoxSettings } from "./BoxSettings";
import { OneDriveSettings } from "./OneDriveSettings";
import { GoogleWorkspaceSettings } from "./GoogleWorkspaceSettings";
import { AgentMailSettings } from "./AgentMailSettings";
import { DropboxSettings } from "./DropboxSettings";
import { TeamsMeetingSettings } from "./TeamsMeetingSettings";
import { MeetingRecorderSettings } from "./MeetingRecorder/MeetingRecorderSettings";
import { SharePointSettings } from "./SharePointSettings";
import { PactSettings } from "./PactSettings";
import { ConnectorBrandIcon } from "./ConnectorBrandIcon";
import { NATIVE_INTEGRATIONS, type NativeIntegrationKey } from "./native-integration-catalog";
import type { AddToolsSelection } from "./AddToolsPanel";
import { ManagedAccountsPanel } from "./ManagedAccountsPanel";
import { invokeMcpApi } from "../host/browser-mcp-bridge";
import { MCPLaunchPlanReview } from "./MCPLaunchPlanReview";
import type { MCPLaunchPlanPreview } from "./MCPLaunchPlanReview";
import { getCatalog, translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";
import type { SupportedLanguage } from "../i18n";

// Types (matching preload types)
type MCPConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting" | "error";

type MCPServerConfig = {
  registryId?: string;
  disabledTools?: string[];
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
};

type MCPServerStatus = {
  id: string;
  name: string;
  status: MCPConnectionStatus;
  error?: string;
  tools: Array<{ name: string }>;
  /** Admin policy blocks this connector; `error` carries the reason. */
  blockedByPolicy?: boolean;
};

type MCPSettingsData = {
  servers: MCPServerConfig[];
};

type ConnectorCategory =
  | ""
  | "crm"
  | "productivity"
  | "communication"
  | "finance"
  | "legal"
  | "devtools";

interface ConnectorDefinition {
  key: string;
  name: string;
  registryId: string;
  description: string;
  supportsOAuth: boolean;
  provider?: ConnectorProvider;
  envFields?: ConnectorEnvField[];
}

interface ConnectorsSettingsProps {
  onCreateTask?: (title: string, prompt: string, connectorsOff?: string[]) => void;
  initialSelection?: AddToolsSelection;
  onSetupClosed?: () => void;
}

const SHIPPED_CONNECTOR_IDS = new Set([
  "salesforce",
  "jira",
  "hubspot",
  "zendesk",
  "servicenow",
  "linear",
  "asana",
  "okta",
  "resend",
  "google-workspace",
  "discord",
  "figma",
  "vercel",
  "monday",
  "maps",
  "home-assistant",
  "miro",
  "meshy",
  "supabase",
  "excalidraw",
  "stripe",
  "huggingface",
  "ahrefs",
  "mermaid-chart",
  "cloudflare",
  "make",
  "clinical-trials",
  "smartsheet",
  "netlify",
  "airtable",
  "paypal",
  "square",
  "attio",
  "honeycomb",
  "calcom",
  "cloudinary",
  "tavily",
  "tldraw",
  "amplitude",
  "clerk",
  "mem",
  "grafana",
  "mailtrap",
  "socket",
  "metabase",
  "shadcn-ui",
  "growthbook",
  "drafts",
  "fantastical",
  "tomba",
  "daloopa",
  "morningstar",
  "spglobal",
  "factset",
  "moodys",
  "mtnewswires",
  "aiera",
  "lseg",
  "pitchbook",
  "chronograph",
  "egnyte",
]);

interface IntegrationDefinition {
  key: string;
  name: string;
  description: string;
  component: ReactNode;
}

const INTEGRATION_COMPONENTS: Record<NativeIntegrationKey, ReactNode> = {
  notion: <NotionSettings />,
  sharepoint: <SharePointSettings />,
  onedrive: <OneDriveSettings />,
  googleworkspace: <GoogleWorkspaceSettings />,
  agentmail: <AgentMailSettings />,
  box: <BoxSettings />,
  dropbox: <DropboxSettings />,
  "teams-meetings": <TeamsMeetingSettings />,
  "meeting-recorder": <MeetingRecorderSettings />,
  pact: <PactSettings />,
};

const integrationMeta = (key: NativeIntegrationKey, language: SupportedLanguage) => {
  const prefix = `settings.storage.integration.${key}`;
  const catalog = getCatalog(language);
  return {
    name: catalog[`${prefix}.name`],
    description: catalog[`${prefix}.description`],
  };
};

const getIntegrations = (language: SupportedLanguage): IntegrationDefinition[] =>
  NATIVE_INTEGRATIONS.map((integration) => ({
    key: integration.key,
    ...integrationMeta(integration.key, language),
    component: INTEGRATION_COMPONENTS[integration.key],
  }));

/** Field labels keyed by a stable id, so the connector list stays language-independent. */
type ConnectorFieldSpec = {
  key: string;
  labelKey: string;
  placeholderKey?: string;
  placeholderLiteral?: string;
  type?: "text" | "password";
};

function resolveEnvField(
  field: ConnectorFieldSpec,
  language: SupportedLanguage,
): ConnectorEnvField {
  const catalog = getCatalog(language);
  return {
    key: field.key,
    label: catalog[`settings.connectors.components.field.${field.labelKey}`],
    placeholder:
      field.placeholderLiteral ??
      (field.placeholderKey
        ? catalog[`settings.connectors.components.placeholder.${field.placeholderKey}`]
        : undefined),
    type: field.type,
  };
}

const f = (
  key: string,
  labelKey: string,
  extra: {
    placeholderKey?: string;
    placeholder?: string;
    type?: "text" | "password";
  } = {},
): ConnectorFieldSpec => ({
  key,
  labelKey,
  placeholderKey: extra.placeholderKey,
  placeholderLiteral: extra.placeholder,
  type: extra.type,
});

/*
 * The connector list keeps the stable identifier, name and description key, one field
 * spec per environment variable, plus the category. Descriptions and field labels resolve
 * from the catalog at render time so the list does not hold language.
 */
type ConnectorMeta = {
  key: string;
  name: string;
  descriptionKey: string;
  supportsOAuth: boolean;
  provider?: ConnectorProvider;
  envFields?: ConnectorFieldSpec[];
};

function getConnectors(language: SupportedLanguage): ConnectorDefinition[] {
  const catalog = getCatalog(language);
  return CONNECTORS_META.map((connector) => ({
    key: connector.key,
    name: connector.name,
    registryId: connector.key,
    description:
      connector.key === "salesforce"
        ? "Account briefs, pipeline, support cases and follow-ups."
        : (catalog[`settings.connectors.components.desc.${connector.descriptionKey}`] ?? ""),
    supportsOAuth: connector.supportsOAuth,
    provider: connector.provider,
    envFields: connector.envFields?.map((field) => resolveEnvField(field, language)),
  }));
}

const CONNECTORS_META: ConnectorMeta[] = [
  {
    key: "salesforce",
    name: "Salesforce",
    descriptionKey: "salesforce",
    supportsOAuth: true,
    provider: "salesforce",
  },
  {
    key: "jira",
    name: "Jira",
    descriptionKey: "jira",
    supportsOAuth: true,
    provider: "jira",
  },
  {
    key: "hubspot",
    name: "HubSpot",
    descriptionKey: "hubspot",
    supportsOAuth: true,
    provider: "hubspot",
  },
  {
    key: "zendesk",
    name: "Zendesk",
    descriptionKey: "zendesk",
    supportsOAuth: true,
    provider: "zendesk",
  },
  {
    key: "servicenow",
    name: "ServiceNow",
    descriptionKey: "servicenow",
    supportsOAuth: false,
    envFields: [
      f("SERVICENOW_INSTANCE_URL", "instanceUrl", {
        placeholder: "https://instance.service-now.com",
      }),
      f("SERVICENOW_INSTANCE", "instanceSubdomain", { placeholderKey: "instanceSubdomain" }),
      f("SERVICENOW_USERNAME", "username"),
      f("SERVICENOW_PASSWORD", "password", { type: "password" }),
      f("SERVICENOW_ACCESS_TOKEN", "accessToken", { type: "password" }),
    ],
  },
  {
    key: "linear",
    name: "Linear",
    descriptionKey: "linear",
    supportsOAuth: false,
    envFields: [f("LINEAR_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "asana",
    name: "Asana",
    descriptionKey: "asana",
    supportsOAuth: false,
    envFields: [f("ASANA_ACCESS_TOKEN", "accessToken", { type: "password" })],
  },
  {
    key: "okta",
    name: "Okta",
    descriptionKey: "okta",
    supportsOAuth: false,
    envFields: [
      f("OKTA_BASE_URL", "oktaBaseUrl", { placeholder: "https://your-org.okta.com" }),
      f("OKTA_API_TOKEN", "apiToken", { type: "password" }),
    ],
  },
  {
    key: "resend",
    name: "Resend",
    descriptionKey: "resend",
    supportsOAuth: false,
    envFields: [
      f("RESEND_API_KEY", "apiKey", { type: "password" }),
      f("RESEND_BASE_URL", "baseUrl", { placeholder: "https://api.resend.com" }),
    ],
  },
  {
    key: "google-workspace",
    name: "Google Workspace",
    descriptionKey: "google-workspace",
    supportsOAuth: true,
    provider: "google-workspace",
  },
  {
    key: "discord",
    name: "Discord",
    descriptionKey: "discord",
    supportsOAuth: false,
    envFields: [
      f("DISCORD_BOT_TOKEN", "botToken", { type: "password" }),
      f("DISCORD_APPLICATION_ID", "applicationId"),
      f("DISCORD_GUILD_ID", "defaultGuildIdOptional"),
    ],
  },
  {
    key: "figma",
    name: "Figma",
    descriptionKey: "figma",
    supportsOAuth: false,
    envFields: [f("FIGMA_ACCESS_TOKEN", "accessToken", { type: "password" })],
  },
  {
    key: "vercel",
    name: "Vercel",
    descriptionKey: "vercel",
    supportsOAuth: false,
    envFields: [f("VERCEL_TOKEN", "token", { type: "password" })],
  },
  {
    key: "monday",
    name: "monday.com",
    descriptionKey: "monday",
    supportsOAuth: false,
    envFields: [f("MONDAY_API_TOKEN", "apiToken", { type: "password" })],
  },
  {
    key: "maps",
    name: "Maps",
    descriptionKey: "maps",
    supportsOAuth: false,
    envFields: [
      f("MAPS_PROVIDER", "provider", { placeholderKey: "auto" }),
      f("GOOGLE_MAPS_API_KEY", "googleMapsApiKeyOptional", { type: "password" }),
      f("NOMINATIM_BASE_URL", "nominatimBaseUrlOptional", {
        placeholder: "https://nominatim.openstreetmap.org",
      }),
      f("OSRM_BASE_URL", "osrmBaseUrlOptional", {
        placeholder: "https://router.project-osrm.org",
      }),
      f("MAPS_TIMEZONE_LOOKUP", "timezoneLookup", { placeholderKey: "auto" }),
    ],
  },
  {
    key: "home-assistant",
    name: "Home Assistant",
    descriptionKey: "home-assistant",
    supportsOAuth: false,
    envFields: [
      f("HOME_ASSISTANT_URL", "instanceUrl", { placeholder: "http://homeassistant.local:8123" }),
      f("HOME_ASSISTANT_TOKEN", "longLivedAccessToken", { type: "password" }),
      f("HOME_ASSISTANT_ALLOWED_DOMAINS", "controllableDomains", {
        placeholder: "light,switch,climate",
      }),
      f("HOME_ASSISTANT_ALLOWED_ENTITIES", "controllableEntities", {
        placeholder: "lock.front_door,switch.fan_*",
      }),
    ],
  },
  {
    key: "miro",
    name: "Miro",
    descriptionKey: "miro",
    supportsOAuth: false,
    envFields: [f("MIRO_OAUTH_TOKEN", "oauthToken", { type: "password" })],
  },
  {
    key: "meshy",
    name: "Meshy",
    descriptionKey: "meshy",
    supportsOAuth: false,
    envFields: [
      f("MESHY_API_KEY", "meshyApiKey", { type: "password", placeholderKey: "meshyKey" }),
    ],
  },
  {
    key: "supabase",
    name: "Supabase",
    descriptionKey: "supabase",
    supportsOAuth: false,
    envFields: [
      f("SUPABASE_URL", "projectUrl", { placeholder: "https://xxx.supabase.co" }),
      f("SUPABASE_SERVICE_ROLE_KEY", "serviceRoleKey", { type: "password" }),
    ],
  },
  {
    key: "excalidraw",
    name: "Excalidraw",
    descriptionKey: "excalidraw",
    supportsOAuth: false,
  },
  {
    key: "stripe",
    name: "Stripe",
    descriptionKey: "stripe",
    supportsOAuth: false,
    envFields: [f("STRIPE_SECRET_KEY", "secretKey", { type: "password" })],
  },
  {
    key: "huggingface",
    name: "Hugging Face",
    descriptionKey: "huggingface",
    supportsOAuth: false,
    envFields: [f("HUGGINGFACE_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "ahrefs",
    name: "Ahrefs",
    descriptionKey: "ahrefs",
    supportsOAuth: false,
    envFields: [f("API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "mermaid-chart",
    name: "Mermaid Chart",
    descriptionKey: "mermaid-chart",
    supportsOAuth: false,
  },
  {
    key: "cloudflare",
    name: "Cloudflare Developer Platform",
    descriptionKey: "cloudflare",
    supportsOAuth: false,
  },
  {
    key: "make",
    name: "Make",
    descriptionKey: "make",
    supportsOAuth: false,
    envFields: [
      f("MAKE_API_KEY", "apiKey", { type: "password" }),
      f("MAKE_TEAM_ID", "teamIdOptional", { placeholderKey: "teamIdOptional" }),
    ],
  },
  {
    key: "clinical-trials",
    name: "Clinical Trials",
    descriptionKey: "clinical-trials",
    supportsOAuth: false,
  },
  {
    key: "smartsheet",
    name: "Smartsheet",
    descriptionKey: "smartsheet",
    supportsOAuth: false,
    envFields: [f("SMARTSHEET_API_KEY", "apiToken", { type: "password" })],
  },
  {
    key: "netlify",
    name: "Netlify",
    descriptionKey: "netlify",
    supportsOAuth: false,
    envFields: [
      f("NETLIFY_PERSONAL_ACCESS_TOKEN", "personalAccessTokenOptional", { type: "password" }),
    ],
  },
  {
    key: "airtable",
    name: "Airtable",
    descriptionKey: "airtable",
    supportsOAuth: false,
    envFields: [f("AIRTABLE_API_KEY", "personalAccessToken", { type: "password" })],
  },
  {
    key: "paypal",
    name: "PayPal",
    descriptionKey: "paypal",
    supportsOAuth: false,
    envFields: [
      f("PAYPAL_ACCESS_TOKEN", "accessToken", { type: "password" }),
      f("PAYPAL_ENVIRONMENT", "environment", { placeholderKey: "paypalEnvironment" }),
    ],
  },
  {
    key: "square",
    name: "Square",
    descriptionKey: "square",
    supportsOAuth: false,
    envFields: [
      f("ACCESS_TOKEN", "squareAccessToken", { type: "password" }),
      f("SANDBOX", "sandboxMode", { placeholderKey: "squareSandbox" }),
    ],
  },
  {
    key: "attio",
    name: "Attio",
    descriptionKey: "attio",
    supportsOAuth: false,
    envFields: [f("ATTIO_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "honeycomb",
    name: "Honeycomb",
    descriptionKey: "honeycomb",
    supportsOAuth: false,
    envFields: [f("HONEYCOMB_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "calcom",
    name: "Cal.com",
    descriptionKey: "calcom",
    supportsOAuth: false,
    envFields: [f("CAL_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "cloudinary",
    name: "Cloudinary",
    descriptionKey: "cloudinary",
    supportsOAuth: false,
    envFields: [
      f("CLOUDINARY_CLOUD_NAME", "cloudName"),
      f("CLOUDINARY_API_KEY", "apiKey", { type: "password" }),
      f("CLOUDINARY_API_SECRET", "apiSecret", { type: "password" }),
    ],
  },
  {
    key: "tavily",
    name: "Tavily",
    descriptionKey: "tavily",
    supportsOAuth: false,
    envFields: [f("TAVILY_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "tldraw",
    name: "tldraw",
    descriptionKey: "tldraw",
    supportsOAuth: false,
    envFields: [f("TLDRAW_DIR", "tldrawDirectory", { placeholderKey: "tldrawDirectory" })],
  },
  {
    key: "amplitude",
    name: "Amplitude",
    descriptionKey: "amplitude",
    supportsOAuth: false,
    envFields: [f("AMPLITUDE_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "clerk",
    name: "Clerk",
    descriptionKey: "clerk",
    supportsOAuth: false,
    envFields: [f("CLERK_API_KEY", "secretKey", { type: "password" })],
  },
  {
    key: "mem",
    name: "Mem",
    descriptionKey: "mem",
    supportsOAuth: false,
    envFields: [f("MEM_API_KEY", "apiKey", { type: "password" })],
  },
  {
    key: "grafana",
    name: "Grafana",
    descriptionKey: "grafana",
    supportsOAuth: false,
    envFields: [
      f("GRAFANA_URL", "baseUrl", { placeholder: "https://your-grafana.com" }),
      f("GRAFANA_SERVICE_ACCOUNT_TOKEN", "serviceAccountToken", { type: "password" }),
    ],
  },
  {
    key: "mailtrap",
    name: "Mailtrap",
    descriptionKey: "mailtrap",
    supportsOAuth: false,
    envFields: [
      f("MAILTRAP_API_TOKEN", "apiToken", { type: "password" }),
      f("DEFAULT_FROM_EMAIL", "defaultFromEmail"),
      f("MAILTRAP_ACCOUNT_ID", "accountId"),
    ],
  },
  {
    key: "socket",
    name: "Socket",
    descriptionKey: "socket",
    supportsOAuth: false,
    envFields: [f("SOCKET_API_KEY", "apiKeyOptionalForPublic", { type: "password" })],
  },
  {
    key: "metabase",
    name: "Metabase",
    descriptionKey: "metabase",
    supportsOAuth: false,
    envFields: [
      f("METABASE_URL", "baseUrl", { placeholder: "https://your-metabase.com" }),
      f("METABASE_API_KEY", "apiKey", { type: "password" }),
    ],
  },
  {
    key: "shadcn-ui",
    name: "Shadcn UI",
    descriptionKey: "shadcn-ui",
    supportsOAuth: false,
  },
  {
    key: "growthbook",
    name: "GrowthBook",
    descriptionKey: "growthbook",
    supportsOAuth: false,
    envFields: [f("GB_API_KEY", "apiKey", { type: "password" }), f("GB_EMAIL", "email")],
  },
  {
    key: "drafts",
    name: "Drafts",
    descriptionKey: "drafts",
    supportsOAuth: false,
  },
  {
    key: "fantastical",
    name: "Fantastical",
    descriptionKey: "fantastical",
    supportsOAuth: false,
  },
  {
    key: "tomba",
    name: "Tomba",
    descriptionKey: "tomba",
    supportsOAuth: false,
    envFields: [
      f("TOMBA_API_KEY", "apiKey", { type: "password" }),
      f("TOMBA_SECRET_KEY", "secretKey", { type: "password" }),
    ],
  },
  {
    key: "daloopa",
    name: "Daloopa",
    descriptionKey: "daloopa",
    supportsOAuth: false,
    envFields: [
      f("DALOOPA_API_KEY", "apiKey", { type: "password" }),
      f("DALOOPA_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "morningstar",
    name: "Morningstar",
    descriptionKey: "morningstar",
    supportsOAuth: false,
    envFields: [
      f("MORNINGSTAR_API_KEY", "apiKey", { type: "password" }),
      f("MORNINGSTAR_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "spglobal",
    name: "S&P Global",
    descriptionKey: "spglobal",
    supportsOAuth: false,
    envFields: [
      f("SPGLOBAL_API_KEY", "apiKey", { type: "password" }),
      f("SPGLOBAL_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "factset",
    name: "FactSet",
    descriptionKey: "factset",
    supportsOAuth: false,
    envFields: [
      f("FACTSET_API_KEY", "apiKey", { type: "password" }),
      f("FACTSET_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "moodys",
    name: "Moody's",
    descriptionKey: "moodys",
    supportsOAuth: false,
    envFields: [
      f("MOODYS_API_KEY", "apiKey", { type: "password" }),
      f("MOODYS_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "mtnewswires",
    name: "MT Newswires",
    descriptionKey: "mtnewswires",
    supportsOAuth: false,
    envFields: [
      f("MTNEWSWIRES_API_KEY", "apiKey", { type: "password" }),
      f("MTNEWSWIRES_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "aiera",
    name: "Aiera",
    descriptionKey: "aiera",
    supportsOAuth: false,
    envFields: [f("AIERA_API_KEY", "apiKey", { type: "password" }), f("AIERA_BASE_URL", "baseUrl")],
  },
  {
    key: "lseg",
    name: "LSEG",
    descriptionKey: "lseg",
    supportsOAuth: false,
    envFields: [f("LSEG_API_KEY", "apiKey", { type: "password" }), f("LSEG_BASE_URL", "baseUrl")],
  },
  {
    key: "pitchbook",
    name: "PitchBook",
    descriptionKey: "pitchbook",
    supportsOAuth: false,
    envFields: [
      f("PITCHBOOK_API_KEY", "apiKey", { type: "password" }),
      f("PITCHBOOK_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "chronograph",
    name: "Chronograph",
    descriptionKey: "chronograph",
    supportsOAuth: false,
    envFields: [
      f("CHRONOGRAPH_API_KEY", "apiKey", { type: "password" }),
      f("CHRONOGRAPH_BASE_URL", "baseUrl"),
    ],
  },
  {
    key: "egnyte",
    name: "Egnyte",
    descriptionKey: "egnyte",
    supportsOAuth: false,
    envFields: [
      f("EGNYTE_API_KEY", "apiKey", { type: "password" }),
      f("EGNYTE_BASE_URL", "baseUrl"),
    ],
  },
];

const getStatusColor = (status: MCPConnectionStatus): string => {
  switch (status) {
    case "connected":
      return "var(--color-success)";
    case "connecting":
    case "reconnecting":
      return "var(--color-warning)";
    case "error":
      return "var(--color-error)";
    default:
      return "var(--color-text-tertiary)";
  }
};

type StatusLabels = {
  connected: string;
  connecting: string;
  reconnecting: string;
  error: string;
  disconnected: string;
};

const getStatusText = (status: MCPConnectionStatus, labels: StatusLabels): string => {
  switch (status) {
    case "connected":
      return labels.connected;
    case "connecting":
      return labels.connecting;
    case "reconnecting":
      return labels.reconnecting;
    case "error":
      return labels.error;
    default:
      return labels.disconnected;
  }
};

function matchConnector(config: MCPServerConfig, connector: ConnectorDefinition): boolean {
  if (config.registryId && connector.key === "salesforce")
    return config.registryId === connector.registryId;
  const nameMatch = config.name.toLowerCase().includes(connector.key);
  const argsMatch = (config.args || []).some((arg) => arg.toLowerCase().includes(connector.key));
  const commandMatch = (config.command || "").toLowerCase().includes(connector.key);
  return nameMatch || argsMatch || commandMatch;
}

function getConnectorCategory(connector: ConnectorDefinition): Exclude<ConnectorCategory, ""> {
  if (["salesforce", "hubspot", "zendesk"].includes(connector.key)) {
    return "crm";
  }
  if (["discord", "resend", "mailtrap"].includes(connector.key)) {
    return "communication";
  }
  if (
    [
      "jira",
      "linear",
      "asana",
      "servicenow",
      "okta",
      "figma",
      "vercel",
      "monday",
      "excalidraw",
      "supabase",
      "netlify",
      "honeycomb",
      "tavily",
      "amplitude",
      "clerk",
      "grafana",
      "socket",
      "metabase",
      "shadcn-ui",
      "growthbook",
      "tomba",
    ].includes(connector.key)
  ) {
    return "devtools";
  }
  if (
    [
      "miro",
      "meshy",
      "huggingface",
      "mermaid-chart",
      "maps",
      "home-assistant",
      "make",
      "smartsheet",
      "airtable",
      "calcom",
      "cloudinary",
      "tldraw",
      "mem",
      "drafts",
      "fantastical",
    ].includes(connector.key)
  ) {
    return "productivity";
  }
  if (["paypal", "stripe", "square", "attio"].includes(connector.key)) {
    return "crm";
  }
  if (
    [
      "daloopa",
      "morningstar",
      "spglobal",
      "factset",
      "moodys",
      "mtnewswires",
      "aiera",
      "lseg",
      "pitchbook",
      "chronograph",
      "egnyte",
    ].includes(connector.key)
  ) {
    return "finance";
  }
  if (["ahrefs", "cloudflare"].includes(connector.key)) {
    return "devtools";
  }
  if (["clinical-trials"].includes(connector.key)) {
    return "legal";
  }
  return "productivity";
}

function getIntegrationCategory(): Exclude<ConnectorCategory, ""> {
  return "productivity";
}

function normalizeConnectorSearch(value: string): string {
  return value.trim().toLowerCase();
}

export function ConnectorsSettings({
  onCreateTask,
  initialSelection,
  onSetupClosed,
}: ConnectorsSettingsProps = {}) {
  const { language, t } = useTranslation();
  const emit = (key: string, params?: Record<string, string | number>) =>
    (translate as (l: string, k: string, p?: Record<string, string | number>) => string)(
      getLanguage(),
      key,
      params,
    );
  const copy = {
    loading: t("settings.connectors.components.loading"),
    heading: t("settings.connectors.components.heading"),
    filterAll: t("settings.connectors.components.filterAll"),
    filterConnected: t("settings.connectors.components.filterConnected"),
    filterAvailable: t("settings.connectors.components.filterAvailable"),
    searchConnectors: t("settings.connectors.components.searchConnectors"),
    clearSearch: t("settings.connectors.components.clearSearch"),
    allCategories: t("settings.connectors.components.allCategories"),
    categoryProductivity: t("settings.connectors.components.categoryProductivity"),
    categoryCommunication: t("settings.connectors.components.categoryCommunication"),
    categoryFinance: t("settings.connectors.components.categoryFinance"),
    categoryLegal: t("settings.connectors.components.categoryLegal"),
    categoryDevTools: t("settings.connectors.components.categoryDevTools"),
    customConnector: t("settings.connectors.components.customConnector"),
    storageProductivitySection: t("settings.connectors.components.storageProductivitySection"),
    mcpConnectorsSection: t("settings.connectors.components.mcpConnectorsSection"),
    blockedByAdministrator: t("settings.connectors.components.blockedByAdministrator"),
    noMatchSearch: t("settings.connectors.components.noMatchSearch"),
    noMatchFilter: t("settings.connectors.components.noMatchFilter"),
    connectorDetails: t("settings.connectors.components.connectorDetails"),
    customConnectorHeading: t("settings.connectors.components.customConnectorHeading"),
    nameLabel: t("settings.connectors.components.nameLabel"),
    commandLabel: t("settings.connectors.components.commandLabel"),
    argumentsLabel: t("settings.connectors.components.argumentsLabel"),
    namePlaceholder: t("settings.connectors.components.namePlaceholder"),
    cancel: t("settings.connectors.components.cancel"),
    adding: t("settings.connectors.components.adding"),
    addConnector: t("settings.connectors.components.addConnector"),
    disconnectFailed: t("settings.connectors.components.disconnectFailed"),
  };
  const statusLabels: StatusLabels = {
    connected: t("settings.connectors.components.connected"),
    connecting: t("settings.connectors.components.statusConnecting"),
    reconnecting: t("settings.connectors.components.statusReconnecting"),
    error: t("settings.connectors.components.statusError"),
    disconnected: t("settings.connectors.components.disconnected"),
  };
  const connectors = useMemo(() => getConnectors(language), [language]);
  const integrations = useMemo(() => getIntegrations(language), [language]);
  const [settings, setSettings] = useState<MCPSettingsData | null>(null);
  const [serverStatuses, setServerStatuses] = useState<MCPServerStatus[]>([]);
  const [registryConnectorIds, setRegistryConnectorIds] = useState<Set<string> | null>(null);
  const [loading, setLoading] = useState(true);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [pendingInstall, setPendingInstall] = useState<{
    registryId: string;
    preview: MCPLaunchPlanPreview;
  } | null>(null);
  const [connectingServer, setConnectingServer] = useState<string | null>(null);
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({});

  const [connectorSetup, setConnectorSetup] = useState<{
    provider: ConnectorProvider;
    serverId: string;
    serverName: string;
    env?: Record<string, string>;
  } | null>(null);

  const [envModal, setEnvModal] = useState<{
    serverId: string;
    serverName: string;
    env?: Record<string, string>;
    fields: ConnectorEnvField[];
  } | null>(null);

  const [activeFilter, setActiveFilter] = useState<"all" | "connected" | "available">("all");
  const [activeCategory, setActiveCategory] = useState<ConnectorCategory>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [detailConnector, setDetailConnector] = useState<{
    connector: ConnectorDefinition;
    config: MCPServerConfig | undefined;
    status: MCPServerStatus | undefined;
  } | null>(null);
  const [integrationModal, setIntegrationModal] = useState<IntegrationDefinition | null>(null);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customCommand, setCustomCommand] = useState("");
  const [customArgs, setCustomArgs] = useState("");
  const [customSaving, setCustomSaving] = useState(false);
  const handledSelection = useRef<string | null>(null);

  useEffect(() => {
    loadData();

    const unsubscribe = window.electronAPI.onMCPStatusChange((statuses) => {
      setServerStatuses(statuses);
    });

    return () => unsubscribe();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      const [loadedSettings, statuses, registry] = await Promise.all([
        invokeMcpApi<MCPSettingsData>("getMCPSettings"),
        invokeMcpApi<MCPServerStatus[]>("getMCPStatus"),
        invokeMcpApi<{ servers: Array<{ id: string }> }>("fetchMCPRegistry").catch(() => null),
      ]);
      setSettings(loadedSettings);
      setServerStatuses(statuses);
      if (registry?.servers) {
        setRegistryConnectorIds(new Set(registry.servers.map((server: Any) => String(server.id))));
      } else {
        setRegistryConnectorIds(null);
      }
    } catch (error) {
      console.error("Failed to load connector settings:", error);
    } finally {
      setLoading(false);
    }
  };

  const connectorRows = useMemo(() => {
    if (!settings) return [];
    return connectors
      .filter((connector) => SHIPPED_CONNECTOR_IDS.has(connector.registryId))
      .flatMap((connector) => {
        const matches = settings.servers.filter((server) => matchConnector(server, connector));
        const salesforce = connector.key === "salesforce";
        return (salesforce && matches.length ? matches : [matches[0]]).map(
          (config: MCPServerConfig | undefined) => ({
            connector:
              salesforce && config
                ? {
                    ...connector,
                    name: config.name,
                    description: config.env?.SALESFORCE_INSTANCE_URL || connector.description,
                  }
                : connector,
            config,
            status: config ? serverStatuses.find((s) => s.id === config.id) : undefined,
          }),
        );
      })
      .filter(({ connector, config }) => {
        // Always show already-installed connectors.
        if (config) return true;
        // If registry info is unavailable, keep previous behavior.
        if (!registryConnectorIds) return true;
        // Only advertise connectors currently available from the registry.
        return registryConnectorIds.has(connector.registryId);
      });
  }, [settings, serverStatuses, registryConnectorIds, connectors]);

  // Sync detail view when underlying data changes (e.g. after MCP update)
  useEffect(() => {
    if (!detailConnector || !connectorRows.length) return;
    const row = connectorRows.find(
      (r) =>
        r.connector.key === detailConnector.connector.key &&
        (!detailConnector.config || r.config?.id === detailConnector.config.id),
    );
    if (row && (row.config !== detailConnector.config || row.status !== detailConnector.status)) {
      setDetailConnector({ connector: row.connector, config: row.config, status: row.status });
    }
  }, [connectorRows, detailConnector]);

  const handleInstall = async (connector: ConnectorDefinition, orgLabel?: string) => {
    try {
      setInstallingId(connector.registryId);
      if (window.coworkBrowserHost === true) {
        const preview = await invokeMcpApi<MCPLaunchPlanPreview>(
          "previewMCPServerInstall",
          connector.registryId,
        );
        setPendingInstall({ registryId: connector.registryId, preview });
        return;
      }
      const installed = await invokeMcpApi<MCPServerConfig>(
        "installMCPServer",
        connector.registryId,
        ...(orgLabel ? [orgLabel] : []),
      );
      await loadData();
      if (connector.key === "salesforce" && installed?.id) {
        setDetailConnector({
          connector: { ...connector, name: installed.name },
          config: installed,
          status: undefined,
        });
        setConnectorSetup({
          provider: "salesforce",
          serverId: installed.id,
          serverName: installed.name,
          env: installed.env,
        });
      }
    } catch (error: Any) {
      alert(
        emit("settings.connectors.installFailed", { name: connector.name, message: error.message }),
      );
    } finally {
      setInstallingId(null);
    }
  };

  const confirmInstall = async () => {
    if (!pendingInstall) return;
    try {
      setInstallingId(pendingInstall.registryId);
      await invokeMcpApi(
        "installMCPServer",
        pendingInstall.registryId,
        pendingInstall.preview.approvalToken,
      );
      setPendingInstall(null);
      await loadData();
    } catch (error: Any) {
      setPendingInstall(null);
      alert(emit("settings.connectors.installConnectorFailed", { message: error.message }));
    } finally {
      setInstallingId(null);
    }
  };

  const handleConnectServer = async (serverId: string) => {
    try {
      setConnectingServer(serverId);
      setConnectionErrors((prev) => {
        const { [serverId]: _, ...rest } = prev;
        return rest;
      });
      await invokeMcpApi("connectMCPServer", serverId);
      await loadData();
    } catch (error: Any) {
      setConnectionErrors((prev) => ({
        ...prev,
        [serverId]:
          error.message || emit("settings.connectors.components.profile.connectionFailed"),
      }));
    } finally {
      setConnectingServer(null);
    }
  };

  const handleDisconnectServer = async (serverId: string) => {
    try {
      setConnectingServer(serverId);
      setConnectionErrors((prev) => {
        const { [serverId]: _, ...rest } = prev;
        return rest;
      });
      await invokeMcpApi("disconnectMCPServer", serverId);
      await loadData();
    } catch (error: Any) {
      setConnectionErrors((prev) => ({
        ...prev,
        [serverId]: error.message || copy.disconnectFailed,
      }));
    } finally {
      setConnectingServer(null);
    }
  };

  const handleSaveCustom = async () => {
    if (!customName.trim() || !customCommand.trim()) return;
    try {
      setCustomSaving(true);
      const args = customArgs
        .split(" ")
        .map((a) => a.trim())
        .filter(Boolean);
      await invokeMcpApi("addMCPServer", {
        name: customName.trim(),
        command: customCommand.trim(),
        args,
        env: {},
        enabled: true,
        transport: "stdio" as const,
      });
      await loadData();
      setShowCustomForm(false);
      setCustomName("");
      setCustomCommand("");
      setCustomArgs("");
    } catch (error: Any) {
      alert(emit("settings.connectors.addConnectorFailed", { message: error.message }));
    } finally {
      setCustomSaving(false);
    }
  };

  // Open the connector or integration Add Tools pointed at. Hooks must run on every
  // render, so this sits above the loading return; it waits for settings itself.
  useEffect(() => {
    if (!initialSelection || handledSelection.current === initialSelection.id) return;
    const targetId = initialSelection.targetId || initialSelection.id;
    const integration = integrations.find((item) => item.key === targetId);
    if (integration) {
      setIntegrationModal(integration);
      handledSelection.current = initialSelection.id;
      return;
    }
    if (!settings) return;
    const row = connectorRows.find(
      ({ connector }) =>
        connector.key === targetId ||
        connector.registryId === targetId ||
        connector.name === initialSelection.name,
    );
    if (row) {
      setDetailConnector({ connector: row.connector, config: row.config, status: row.status });
      handledSelection.current = initialSelection.id;
    } else {
      setSearchQuery(initialSelection.name);
      handledSelection.current = initialSelection.id;
    }
  }, [connectorRows, initialSelection, settings, integrations]);

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {copy.loading}
      </div>
    );
  }

  const connectedCount = connectorRows.filter((r) => r.status?.status === "connected").length;
  // Native setup entries are also shown in All and Available, so include them
  // in those catalog totals alongside the MCP connectors.
  const allCount = connectorRows.length + integrations.length;
  const availableCount =
    connectorRows.filter((r) => r.status?.status !== "connected").length + integrations.length;
  const normalizedSearchQuery = normalizeConnectorSearch(searchQuery);

  const filteredRows = connectorRows
    .filter(({ status }) => {
      if (activeFilter === "connected") return status?.status === "connected";
      if (activeFilter === "available") return status?.status !== "connected";
      return true;
    })
    .filter(
      ({ connector }) =>
        activeCategory === "" || getConnectorCategory(connector) === activeCategory,
    )
    .filter(({ connector }) => {
      if (!normalizedSearchQuery) return true;
      return [connector.name, connector.description, connector.key, connector.registryId].some(
        (value) => (value || "").toLowerCase().includes(normalizedSearchQuery),
      );
    });

  const filteredIntegrations = integrations
    .filter((_integration) => activeCategory === "" || getIntegrationCategory() === activeCategory)
    .filter((integration) => {
      if (!normalizedSearchQuery) return true;
      return [integration.name, integration.description, integration.key].some((value) =>
        value.toLowerCase().includes(normalizedSearchQuery),
      );
    });
  const showIntegrationResults = activeFilter !== "connected" && filteredIntegrations.length > 0;
  const showConnectorEmpty = filteredRows.length === 0 && !showIntegrationResults;
  const showMcpDivider = showIntegrationResults && filteredRows.length > 0;

  return (
    <div className="settings-section connector-marketplace" lang={language}>
      <div className="settings-section-header">
        <h3>{copy.heading}</h3>
      </div>

      <ManagedAccountsPanel />

      <div className="cm-toolbar">
        <div className="cm-filter-tabs" role="tablist">
          {(
            [
              { key: "all", label: copy.filterAll, count: allCount },
              { key: "connected", label: copy.filterConnected, count: connectedCount },
              { key: "available", label: copy.filterAvailable, count: availableCount },
            ] as const
          ).map(({ key, label, count }) => (
            <button
              key={key}
              role="tab"
              aria-selected={activeFilter === key}
              className={`cm-filter-tab${activeFilter === key ? " cm-filter-tab--active" : ""}`}
              onClick={() => setActiveFilter(key)}
            >
              {label}
              <span className="cm-filter-count">{count}</span>
            </button>
          ))}
        </div>

        <div className="cm-toolbar-right">
          <div className="cm-search" role="search">
            <Search size={14} strokeWidth={2} aria-hidden="true" />
            <input
              type="search"
              aria-label={copy.searchConnectors}
              placeholder={copy.searchConnectors}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="cm-search-clear"
                aria-label={copy.clearSearch}
                onClick={() => setSearchQuery("")}
              >
                <X size={13} strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </div>
          <select
            className="cm-category-select"
            value={activeCategory}
            onChange={(e) => setActiveCategory(e.target.value as ConnectorCategory)}
          >
            <option value="">{copy.allCategories}</option>
            <option value="crm">CRM</option>
            <option value="productivity">{copy.categoryProductivity}</option>
            <option value="communication">{copy.categoryCommunication}</option>
            <option value="finance">{copy.categoryFinance}</option>
            <option value="legal">{copy.categoryLegal}</option>
            <option value="devtools">{copy.categoryDevTools}</option>
          </select>
          <button className="button-primary button-small" onClick={() => setShowCustomForm(true)}>
            {copy.customConnector}
          </button>
        </div>
      </div>

      {showIntegrationResults && (
        <>
          <div className="cm-section-divider">
            <span className="cm-section-label">{copy.storageProductivitySection}</span>
          </div>
          <div className="cm-grid">
            {filteredIntegrations.map((integration) => (
              <button
                key={integration.key}
                className="cm-card"
                onClick={() => setIntegrationModal(integration)}
              >
                <ConnectorBrandIcon
                  connectorKey={integration.key}
                  name={integration.name}
                  className="cm-card-icon"
                />
                <div className="cm-card-body">
                  <span className="cm-card-name">{integration.name}</span>
                  <span className="cm-card-desc">{integration.description}</span>
                </div>
              </button>
            ))}
          </div>
          {showMcpDivider && (
            <div className="cm-section-divider">
              <span className="cm-section-label">{copy.mcpConnectorsSection}</span>
            </div>
          )}
        </>
      )}

      {(filteredRows.length > 0 || showConnectorEmpty) && (
        <div className="cm-grid">
          {filteredRows.map(({ connector, config, status }) => {
            const isConnected = status?.status === "connected";
            const serverStatus = status?.status || "disconnected";
            return (
              <button
                key={connector.key + (config?.id ?? "")}
                className={`cm-card${isConnected ? " cm-card--connected" : ""}`}
                onClick={() => setDetailConnector({ connector, config, status })}
              >
                {isConnected && (
                  <span
                    className="cm-card-connected-badge"
                    aria-label={t("settings.connectors.connected")}
                  >
                    ✓
                  </span>
                )}
                <ConnectorBrandIcon
                  connectorKey={connector.key}
                  name={connector.name}
                  className="cm-card-icon"
                />
                <div className="cm-card-body">
                  <span className="cm-card-name">{connector.name}</span>
                  <span className="cm-card-desc">{connector.description}</span>
                </div>
                {config && (!isConnected || status?.blockedByPolicy) && (
                  <span
                    className="cm-card-status-dot"
                    style={{
                      backgroundColor: getStatusColor(
                        status?.blockedByPolicy ? "error" : serverStatus,
                      ),
                    }}
                    title={
                      status?.blockedByPolicy
                        ? copy.blockedByAdministrator
                        : getStatusText(serverStatus, statusLabels)
                    }
                  />
                )}
              </button>
            );
          })}

          {showConnectorEmpty && (
            <div className="cm-empty">
              {normalizedSearchQuery ? copy.noMatchSearch : copy.noMatchFilter}
            </div>
          )}
        </div>
      )}

      {integrationModal && (
        <div
          className="mcp-modal-overlay"
          onClick={() => {
            setIntegrationModal(null);
            onSetupClosed?.();
          }}
        >
          <ModalDialog
            onClose={() => {
              setIntegrationModal(null);
              onSetupClosed?.();
            }}
            aria-label={copy.connectorDetails}
            className="cm-integration-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cm-detail-header">
              <ConnectorBrandIcon
                connectorKey={integrationModal.key}
                name={integrationModal.name}
                className="cm-detail-icon"
              />
              <div className="cm-detail-title">
                <h2>{integrationModal.name}</h2>
                <p className="cm-detail-subtitle">{integrationModal.description}</p>
              </div>
              <button
                className="mcp-modal-close"
                onClick={() => {
                  setIntegrationModal(null);
                  onSetupClosed?.();
                }}
              >
                ×
              </button>
            </div>
            <div className="cm-integration-modal-body">{integrationModal.component}</div>
          </ModalDialog>
        </div>
      )}

      {detailConnector && (
        <ConnectorProfileView
          connector={detailConnector.connector}
          config={detailConnector.config}
          status={detailConnector.status}
          installingId={installingId}
          connectingServer={connectingServer}
          connectionErrors={connectionErrors}
          onClose={() => {
            setDetailConnector(null);
            onSetupClosed?.();
          }}
          onInstall={handleInstall}
          onStartTask={
            onCreateTask && detailConnector.config
              ? (title, prompt) => {
                  const selected = detailConnector.config;
                  if (selected)
                    onCreateTask(
                      title,
                      prompt,
                      otherSalesforceConnections(connectorRows, selected.id),
                    );
                }
              : undefined
          }
          onConnect={handleConnectServer}
          onDisconnect={handleDisconnectServer}
          onOpenSetup={(p, id, name, env) =>
            setConnectorSetup({ provider: p, serverId: id, serverName: name, env })
          }
          onOpenEnvModal={(id, name, env, fields) =>
            setEnvModal({ serverId: id, serverName: name, env, fields })
          }
          onUpdate={loadData}
        />
      )}

      {showCustomForm && (
        <div className="mcp-modal-overlay" onClick={() => setShowCustomForm(false)}>
          <ModalDialog
            onClose={() => setShowCustomForm(false)}
            aria-label={copy.customConnectorHeading}
            className="cm-custom-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cm-custom-modal-header">
              <h3>{copy.customConnectorHeading}</h3>
              <button className="mcp-modal-close" onClick={() => setShowCustomForm(false)}>
                ×
              </button>
            </div>
            <div className="cm-custom-modal-body">
              <div className="settings-field">
                <label className="settings-label">{copy.nameLabel}</label>
                <input
                  className="settings-input"
                  type="text"
                  placeholder={copy.namePlaceholder}
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label className="settings-label">{copy.commandLabel}</label>
                <input
                  className="settings-input"
                  type="text"
                  placeholder="npx"
                  value={customCommand}
                  onChange={(e) => setCustomCommand(e.target.value)}
                />
              </div>
              <div className="settings-field">
                <label className="settings-label">{copy.argumentsLabel}</label>
                <input
                  className="settings-input"
                  type="text"
                  placeholder="-y @my-org/my-mcp-server"
                  value={customArgs}
                  onChange={(e) => setCustomArgs(e.target.value)}
                />
              </div>
            </div>
            <div className="cm-custom-modal-footer">
              <button
                className="button-secondary button-small"
                onClick={() => setShowCustomForm(false)}
              >
                {copy.cancel}
              </button>
              <button
                className="button-primary button-small"
                onClick={handleSaveCustom}
                disabled={customSaving || !customName.trim() || !customCommand.trim()}
              >
                {customSaving ? copy.adding : copy.addConnector}
              </button>
            </div>
          </ModalDialog>
        </div>
      )}

      {connectorSetup && (
        <ConnectorSetupModal
          provider={connectorSetup.provider}
          serverId={connectorSetup.serverId}
          serverName={connectorSetup.serverName}
          initialEnv={connectorSetup.env}
          onClose={() => setConnectorSetup(null)}
          onSaved={loadData}
        />
      )}

      {envModal && (
        <ConnectorEnvModal
          serverId={envModal.serverId}
          serverName={envModal.serverName}
          initialEnv={envModal.env}
          fields={envModal.fields}
          onClose={() => setEnvModal(null)}
          onSaved={loadData}
        />
      )}
      {pendingInstall && (
        <MCPLaunchPlanReview
          plan={pendingInstall.preview.plan}
          expiresAt={pendingInstall.preview.expiresAt}
          action="install"
          busy={installingId === pendingInstall.registryId}
          onApprove={confirmInstall}
          onCancel={() => setPendingInstall(null)}
        />
      )}
    </div>
  );
}
