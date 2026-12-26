import { afterEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => {
  const statement = { get: () => undefined, all: () => [], run: () => ({ changes: 0 }) };
  return {
    prepare: () => statement,
    exec: () => undefined,
    pragma: () => [],
    transaction: (run: unknown) => run,
  };
});

vi.mock("electron", () => ({
  app: { getPath: vi.fn().mockReturnValue("/tmp"), isPackaged: false },
}));

vi.mock("../../../database/schema", () => ({
  DatabaseManager: { getInstance: () => ({ getDatabase: () => database }) },
}));

import { ToolRegistry } from "../registry";
import { AppleCalendarTools } from "../apple-calendar-tools";
import { AppleRemindersTools } from "../apple-reminders-tools";
import { BoxTools } from "../box-tools";
import { DropboxTools } from "../dropbox-tools";
import { EmailImapTools } from "../email-imap-tools";
import { GmailTools } from "../gmail-tools";
import { GoogleCalendarTools } from "../google-calendar-tools";
import { GoogleDriveTools } from "../google-drive-tools";
import { GpuMachineTools } from "../gpu-machine-tools";
import { ImageTools } from "../image-tools";
import { KnowledgeGraphTools } from "../knowledge-graph-tools";
import { MailboxTools } from "../mailbox-tools";
import { NotionTools } from "../notion-tools";
import { OneDriveTools } from "../onedrive-tools";
import { PactTools } from "../pact-tools";
import { ScrapingTools } from "../scraping-tools";
import { SharePointTools } from "../sharepoint-tools";
import { SpeculativeRunTools } from "../speculative-run-tools";
import { VideoTools } from "../video-tools";
import { VoiceCallTools } from "../voice-call-tools";
import { WebPreviewTools } from "../web-preview-tools";
import { XSearchTools } from "../x-search-tools";

// Every optional tool class is switched on, so a tool that only appears once an integration is
// set up is checked too. Add a new class with an availability check here.
const TOOLS_WITH_IS_AVAILABLE = [
  AppleCalendarTools,
  AppleRemindersTools,
  ImageTools,
  PactTools,
  SpeculativeRunTools,
  VideoTools,
  WebPreviewTools,
];
const TOOLS_WITH_IS_ENABLED = [
  BoxTools,
  DropboxTools,
  GmailTools,
  GoogleCalendarTools,
  GoogleDriveTools,
  KnowledgeGraphTools,
  NotionTools,
  OneDriveTools,
  ScrapingTools,
  SharePointTools,
  VoiceCallTools,
];

/**
 * Defined tools that cannot run yet. The scraping tools were never connected to the registry.
 * Connecting them opens a network path that first needs its approval and untrusted-content
 * handling reviewed. Remove a name here once its handler exists; don't add new ones.
 */
const KNOWN_TOOLS_WITHOUT_HANDLER = [
  "scrape_extract",
  "scrape_multiple",
  "scrape_page",
  "scrape_session",
  "scraping_status",
];

function registryWithEveryOptionalTool(): Any {
  for (const tools of TOOLS_WITH_IS_AVAILABLE) {
    vi.spyOn(tools, "isAvailable").mockReturnValue(true);
  }
  for (const tools of TOOLS_WITH_IS_ENABLED) {
    vi.spyOn(tools, "isEnabled").mockReturnValue(true);
  }
  vi.spyOn(EmailImapTools.prototype, "isAvailable").mockReturnValue(true);
  vi.spyOn(GpuMachineTools, "isConfigured").mockReturnValue(true);
  vi.spyOn(MailboxTools.prototype, "isAvailable").mockReturnValue(true);
  vi.spyOn(PactTools.prototype, "offeredToTask").mockReturnValue(true);
  vi.spyOn(XSearchTools, "hasCredentials").mockReturnValue(true);

  const workspace = {
    id: "workspace-1",
    name: "Workspace",
    path: "/mock/workspace",
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
    createdAt: 0,
  };
  const daemon = {
    logEvent: vi.fn(),
    registerArtifact: vi.fn(),
    getDatabase: () => database,
    hasEventWaitSupport: () => true,
  };
  const registry = new ToolRegistry(workspace as Any, daemon as Any, "task-1");
  registry.setSwarmToolsAvailable(true);
  registry.setApprovedProofLabCase({ request: { digest: "digest" } } as Any);
  return registry;
}

describe("ToolRegistry handler coverage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("has a handler for every tool it defines", () => {
    const registry = registryWithEveryOptionalTool();
    registry.getTools();
    // Every built-in definition, before settings and policy hide some of them.
    const defined: string[] = [...registry.nativeToolNames];

    // The optional tools really were included.
    expect(defined).toEqual(
      expect.arrayContaining([
        "channel_history",
        "generate_image",
        "gmail_action",
        "gpu_run_command",
        "mailbox_action",
        "notion_action",
        "pact_discover",
        "proof_lab_verify",
        "scrape_page",
        "swarm_note",
        "voice_call",
        "x_search",
      ]),
    );

    const withoutHandler = defined.filter(
      (name) => !registry.handlerRegistry.hasPrimaryHandler(name),
    );
    expect(withoutHandler.sort()).toEqual(KNOWN_TOOLS_WITHOUT_HANDLER);
  });
});
