import { ExecutionEnvironmentSelectionSchema } from "../../shared/execution-environment";
import type { AgentRole, LLMProviderType, UpdateAgentRoleRequest } from "../../shared/types";
import {
  AgentRoleDesktopGroupSchema,
  AgentRoleDesktopHostSchema,
  AgentRoleDesktopNetworkSchema,
  AgentRoleFileAccessSchema,
  AgentRoleModelFieldsSchema,
  AgentRoleWorksOnSchema,
  validateInput,
} from "../utils/validation";

/**
 * A bot's own model from a client: a known provider and a model key, or cleared (empty or
 * null becomes null, "follow the default model"). Fields that were not sent stay absent.
 */
export function normalizeAgentRoleModelFields(request: unknown): {
  providerType?: LLMProviderType | null;
  modelKey?: string | null;
} {
  const raw = (request && typeof request === "object" ? request : {}) as Record<string, unknown>;
  const value = validateInput(
    AgentRoleModelFieldsSchema,
    { providerType: raw.providerType, modelKey: raw.modelKey },
    "bot model",
  );
  return {
    ...(value.providerType !== undefined ? { providerType: value.providerType || null } : {}),
    ...(value.modelKey !== undefined ? { modelKey: value.modelKey || null } : {}),
  };
}

const COMPUTER_FIELDS = {
  worksOn: [AgentRoleWorksOnSchema, "works on"],
  desktopHost: [AgentRoleDesktopHostSchema, "desktop server"],
  desktopGroup: [AgentRoleDesktopGroupSchema, "shared desktop"],
  fileAccess: [AgentRoleFileAccessSchema, "files"],
  desktopNetwork: [AgentRoleDesktopNetworkSchema, "desktop network"],
  executionEnvironment: [ExecutionEnvironmentSelectionSchema.nullable(), "computer execution"],
} as const;

type ComputerField = keyof typeof COMPUTER_FIELDS;

/** Where a bot works, checked. Fields the request leaves out stay out; null resets one. */
export function normalizeAgentRoleComputerFields(
  request: Partial<Record<ComputerField, unknown>>,
): Pick<UpdateAgentRoleRequest, ComputerField> {
  const result: Record<string, unknown> = {};
  for (const [field, [schema, name]] of Object.entries(COMPUTER_FIELDS)) {
    const value = request[field as ComputerField];
    if (value !== undefined) result[field] = validateInput<unknown>(schema, value, name);
  }
  return result as Pick<UpdateAgentRoleRequest, ComputerField>;
}

/** The same for a new bot, which has nothing to reset: null leaves the field unset. */
export function newAgentRoleComputerFields(
  request: Partial<Record<ComputerField, unknown>>,
): Partial<Pick<AgentRole, ComputerField>> {
  return Object.fromEntries(
    Object.entries(normalizeAgentRoleComputerFields(request)).map(([field, value]) => [
      field,
      value ?? undefined,
    ]),
  );
}
