/**
 * Tool names that provider APIs accept.
 *
 * MCP servers can name tools with characters that some provider APIs reject.
 * The bundled Google Workspace connector, for example, uses names such as
 * `google-workspace.calendar_events_list`, while the Anthropic, OpenAI and
 * Bedrock APIs accept only letters, digits, `_` and `-`. Those providers send
 * such a tool under a safe alias and map the model's tool calls back, so the
 * executor, the tool registry and the stored history keep the original names.
 */
import { createHash } from "node:crypto";

import type { LLMContent, LLMMessage, LLMRequest, LLMResponse, LLMToolResult } from "./types";

/** Anthropic Messages API, also behind Anthropic-compatible gateways: `^[a-zA-Z0-9_-]{1,128}$`. */
export const ANTHROPIC_TOOL_NAME_MAX_LENGTH = 128;
/** OpenAI Chat Completions and Responses, and OpenAI-compatible servers: `^[a-zA-Z0-9_-]{1,64}$`. */
export const OPENAI_TOOL_NAME_MAX_LENGTH = 64;
/** Bedrock Converse `toolSpec.name`: `^[a-zA-Z0-9_-]{1,64}$`. */
export const BEDROCK_TOOL_NAME_MAX_LENGTH = 64;

const SAFE_TOOL_NAME = /^[a-zA-Z0-9_-]+$/;
const UNSAFE_TOOL_NAME_CHARS = /[^a-zA-Z0-9_-]/g;

interface ProviderToolNameMap {
  /** At least one name is sent under an alias. */
  readonly renamed: boolean;
  /** The name to send for a name used in the request. */
  toProvider(name: string): string;
  /** The original name for a name the provider returned. Unknown names pass through. */
  fromProvider(name: string): string;
}

export function isProviderSafeToolName(name: string, maxLength: number): boolean {
  return name.length <= maxLength && SAFE_TOOL_NAME.test(name);
}

/**
 * Safe, unique aliases for `names`. A name that is already safe keeps its
 * spelling. Any other name has each unsafe character replaced with `_` and is
 * cut to `maxLength`; when that alias is taken, it ends in a short hash of the
 * original name instead, so the same tool set always maps the same way.
 */
export function buildProviderToolNameMap(
  names: Iterable<string>,
  maxLength: number,
): ProviderToolNameMap {
  const unique = [...new Set(names)].sort();
  const toProvider = new Map<string, string>();
  const fromProvider = new Map<string, string>();
  const assign = (name: string, alias: string) => {
    toProvider.set(name, alias);
    fromProvider.set(alias, name);
  };

  // Reserve the safe names first, so an alias never displaces one of them.
  for (const name of unique) {
    if (isProviderSafeToolName(name, maxLength)) assign(name, name);
  }
  let renamed = false;
  for (const name of unique) {
    if (toProvider.has(name)) continue;
    assign(name, pickAlias(name, maxLength, fromProvider));
    renamed = true;
  }

  return {
    renamed,
    toProvider: (name) => toProvider.get(name) ?? name,
    fromProvider: (name) => fromProvider.get(name) ?? name,
  };
}

function pickAlias(name: string, maxLength: number, taken: ReadonlyMap<string, string>): string {
  const normalized = name.replace(UNSAFE_TOOL_NAME_CHARS, "_");
  const preferred = normalized.slice(0, maxLength);
  // Only collisions and empty names need a hash suffix.
  if (preferred && !taken.has(preferred)) return preferred;
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 8);
  const base = normalized || `tool_${hash}`;
  let alias = base.slice(0, maxLength);
  for (let attempt = 0; taken.has(alias); attempt += 1) {
    const suffix = attempt === 0 ? `_${hash}` : `_${hash}_${attempt}`;
    alias = `${base.slice(0, Math.max(0, maxLength - suffix.length))}${suffix}`;
  }
  return alias;
}

/**
 * Every tool name a request sends: the offered tools, then the tool calls in
 * the history, which can name tools that are no longer offered.
 */
function requestToolNames(request: LLMRequest): string[] {
  const names = (request.tools ?? []).map((tool) => tool.name);
  for (const message of request.messages) {
    if (typeof message.content === "string") continue;
    for (const item of message.content) {
      if (item.type === "tool_use") names.push(item.name);
    }
  }
  return names;
}

function renameToolUses(message: LLMMessage, rename: (name: string) => string): LLMMessage {
  if (typeof message.content === "string") return message;
  const items = message.content as Array<LLMContent | LLMToolResult>;
  if (!items.some((item) => item.type === "tool_use")) return message;
  return {
    ...message,
    content: items.map((item) =>
      item.type === "tool_use" ? { ...item, name: rename(item.name) } : item,
    ) as LLMMessage["content"],
  };
}

/** The request with its tool definitions and tool-call history under provider names. */
function toProviderToolNames(request: LLMRequest, map: ProviderToolNameMap): LLMRequest {
  return {
    ...request,
    ...(request.tools
      ? { tools: request.tools.map((tool) => ({ ...tool, name: map.toProvider(tool.name) })) }
      : {}),
    messages: request.messages.map((message) => renameToolUses(message, map.toProvider)),
  };
}

/** The response with its tool calls under their original names. */
function fromProviderToolNames(response: LLMResponse, map: ProviderToolNameMap): LLMResponse {
  return {
    ...response,
    content: response.content.map((item) =>
      item.type === "tool_use" ? { ...item, name: map.fromProvider(item.name) } : item,
    ),
  };
}

/**
 * Sends `request` with provider-safe tool names and returns the response with
 * the original names. A request whose names are all safe goes out unchanged.
 * Aliases depend only on the tool names in the request, so a conversation that
 * keeps its tools sends the same aliases on every turn, and replayed reasoning
 * still matches its history.
 */
export async function withProviderSafeToolNames(
  request: LLMRequest,
  maxLength: number,
  send: (request: LLMRequest) => Promise<LLMResponse>,
): Promise<LLMResponse> {
  const names = requestToolNames(request);
  if (names.every((name) => isProviderSafeToolName(name, maxLength))) return send(request);
  const map = buildProviderToolNameMap(names, maxLength);
  return fromProviderToolNames(await send(toProviderToolNames(request, map)), map);
}
