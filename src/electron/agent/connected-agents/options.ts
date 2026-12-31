/** The choices an agent offers for a conversation, in its newer and its older form. */
import type { ConnectedAgentChoices, ConnectedAgentOption } from "../../../shared/connected-agents";
import { isRecord, text } from "./rpc";

const MAX_OPTIONS = 10;
const MAX_VALUES = 500;
const MAX_CHARS = 200;

/**
 * Only these are offered. An agent's own "mode" can loosen what it asks about, and an unknown
 * kind could do the same, so both stay as the agent has them.
 */
const KINDS = ["model", "model_config", "speed", "thought_level"] as const;

export interface SessionOption extends ConnectedAgentOption {
  via: "config" | "boolean" | "model";
}

const line = (value: unknown): string =>
  text(value)
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, MAX_CHARS);

function readValues(
  raw: unknown,
  valueKey: "value" | "modelId",
): Array<{ value: string; name: string; description?: string }> {
  const entries = (Array.isArray(raw) ? raw : []).filter(isRecord);
  return entries
    .flatMap((entry) => (Array.isArray(entry.options) ? entry.options.filter(isRecord) : [entry]))
    .slice(0, MAX_VALUES)
    .flatMap((entry) => {
      const value = text(entry[valueKey]);
      if (!value || value.length > MAX_CHARS) return [];
      const description = line(entry.description);
      return [{ value, name: line(entry.name) || value, ...(description ? { description } : {}) }];
    });
}

export function readSessionOptions(result: unknown): SessionOption[] {
  if (!isRecord(result)) return [];
  const options: SessionOption[] = [];
  for (const raw of Array.isArray(result.configOptions) ? result.configOptions : []) {
    if (!isRecord(raw)) continue;
    const id = text(raw.id);
    const kind = KINDS.find((known) => known === raw.category) ?? (id === "model" ? id : undefined);
    if (!id || id.length > MAX_CHARS || !kind) continue;
    const name = line(raw.name) || id;
    if (raw.type === "boolean") {
      const values = [
        { value: "true", name: "On" },
        { value: "false", name: "Off" },
      ];
      options.push({ id, kind, name, current: String(raw.currentValue), values, via: "boolean" });
      continue;
    }
    const values = readValues(raw.options, "value");
    if (values.length > 0) {
      options.push({ id, kind, name, current: text(raw.currentValue), values, via: "config" });
    }
  }
  if (!options.some(({ kind }) => kind === "model") && isRecord(result.models)) {
    const values = readValues(result.models.availableModels, "modelId");
    if (values.length > 0) {
      const current = text(result.models.currentModelId);
      options.push({ id: "model", kind: "model", name: "Model", current, values, via: "model" });
    }
  }
  return options
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
    .slice(0, MAX_OPTIONS);
}

/** For the saved agent and the window. */
export const withoutTransport = (options: readonly SessionOption[]): ConnectedAgentOption[] =>
  options.map(({ via: _via, ...option }) => option);

/**
 * Sets what the person chose, the model first because the other options depend on it. An option
 * without a choice goes back to `own`, what the agent had chosen itself. Returns the names of
 * choices the agent no longer offers.
 */
export async function applyChoices(
  session: {
    options: SessionOption[];
    choose: (option: SessionOption, value: string) => Promise<void>;
  },
  choices: ConnectedAgentChoices,
  own: ConnectedAgentChoices,
): Promise<string[]> {
  const missing: string[] = [];
  const seen = new Set<string>();
  // Looked up again each time, because a choice can change which options there are.
  while (seen.size < MAX_OPTIONS * 2) {
    const option = session.options.find((current) => !seen.has(current.id));
    if (!option) break;
    const { id } = option;
    seen.add(id);
    const offers = (value: string | undefined) =>
      value !== undefined && option.values.some((entry) => entry.value === value);
    const chosen = choices[id];
    if (chosen !== undefined && !offers(chosen)) missing.push(`${option.name}: ${chosen}`);
    const wanted = offers(chosen) ? chosen : own[id];
    if (offers(wanted) && wanted !== option.current) await session.choose(option, wanted);
  }
  for (const [id, chosen] of Object.entries(choices)) {
    if (!seen.has(id)) missing.push(`${id}: ${chosen}`);
  }
  return missing;
}
