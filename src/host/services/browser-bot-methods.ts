import { z } from "zod";
import {
  newAgentRoleComputerFields,
  normalizeAgentRoleComputerFields,
  normalizeAgentRoleModelFields,
} from "../../electron/agents/agent-role-request";
import type { AgentRole, CreateAgentRoleRequest, UpdateAgentRoleRequest } from "../../shared/types";
import { WebApplicationError } from "../web/WebApplication";
import type { BrowserDesktopDefinitions } from "./browser-desktop-rpc";

const TEXT_MAX = 12_000;

const profile = {
  displayName: z.string().trim().min(1).max(200),
  description: z.string().max(TEXT_MAX).optional(),
  systemPrompt: z.string().max(TEXT_MAX).optional(),
  icon: z.string().trim().max(100).optional(),
  // Checked with the desktop app's own rules below.
  providerType: z.unknown().optional(),
  modelKey: z.unknown().optional(),
  worksOn: z.unknown().optional(),
  executionEnvironment: z.unknown().optional(),
  desktopHost: z.unknown().optional(),
  desktopGroup: z.unknown().optional(),
  fileAccess: z.unknown().optional(),
  desktopNetwork: z.unknown().optional(),
};

/** What the browser app's New bot and Edit bot forms hold; nothing else can be set there. */
const CreateBotSchema = z
  .object({
    ...profile,
    name: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .max(200),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{3,8}$/)
      .optional(),
    capabilities: z.tuple([z.literal("code")]),
  })
  .strict();
const UpdateBotSchema = z
  .object({ ...profile, id: z.string().uuid(), displayName: profile.displayName.optional() })
  .strict();

export interface BrowserBotRoles {
  findByName(name: string): Promise<AgentRole | undefined>;
  create(request: CreateAgentRoleRequest): Promise<AgentRole>;
  update(request: UpdateAgentRoleRequest): Promise<AgentRole | undefined>;
}

function check<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof WebApplicationError) throw error;
    const issue = error instanceof z.ZodError ? error.issues[0]?.message : undefined;
    const message = issue ?? (error instanceof Error ? error.message : "Invalid bot settings.");
    throw new WebApplicationError("INVALID_REQUEST", message.slice(0, 400), 400);
  }
}

/** Creates and edits bots in the browser app, under the desktop app's method names. */
export function createBrowserBotDefinitions(roles: BrowserBotRoles): BrowserDesktopDefinitions {
  const change = { capability: "agents.manage", mutation: true, minArgs: 1, maxArgs: 1 } as const;
  return {
    createAgentRole: {
      ...change,
      validate: ([request]) => [
        check(() => {
          const parsed = CreateBotSchema.parse(request);
          return {
            ...parsed,
            ...normalizeAgentRoleModelFields(parsed),
            ...newAgentRoleComputerFields(parsed),
          };
        }),
      ],
      handler: async ([value]) => {
        const request = value as CreateAgentRoleRequest;
        if (await roles.findByName(request.name)) {
          throw new WebApplicationError(
            "CONFLICT",
            `Agent role with name "${request.name}" already exists`,
            409,
          );
        }
        return roles.create(request);
      },
    },
    updateAgentRole: {
      ...change,
      validate: ([request]) => [
        check(() => {
          const parsed = UpdateBotSchema.parse(request);
          return {
            ...parsed,
            ...normalizeAgentRoleModelFields(parsed),
            ...normalizeAgentRoleComputerFields(parsed),
          };
        }),
      ],
      handler: async ([request]) => {
        const updated = await roles.update(request as UpdateAgentRoleRequest);
        if (!updated) throw new WebApplicationError("NOT_FOUND", "Bot could not be found.", 404);
        return updated;
      },
    },
  };
}
