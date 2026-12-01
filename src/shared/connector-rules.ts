/**
 * Rules a person writes for one connector, such as "Never delete tickets" or "Only post in
 * #sales". The model sees them with every tool of that connector, and a call that can change
 * something asks for approval first, with the rules shown.
 */

export const MAX_CONNECTOR_RULES_CHARS = 1000;
export const MAX_CONNECTOR_RULE_LINES = 20;

/** Cleans rules text: no control or format characters, at most 20 non-empty lines, 1,000 characters. */
export function normalizeConnectorRules(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/\p{Cc}|\p{Cf}/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .slice(0, MAX_CONNECTOR_RULE_LINES)
    .join("\n")
    .slice(0, MAX_CONNECTOR_RULES_CHARS)
    .trim();
}

/** The rules as one line for a tool description, e.g. `"Never delete tickets"; "Only #sales"`. */
export function connectorRulesInline(rules: string): string {
  return normalizeConnectorRules(rules)
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.stringify(line))
    .join("; ");
}

/** What the model reads after each tool description of a connector that has rules. */
export function connectorRulesForModel(serverName: string, rules: string | undefined): string {
  const inline = connectorRulesInline(rules ?? "");
  if (!inline) return "";
  return ` The user set these rules for ${JSON.stringify(serverName)}: ${inline}. Follow them. If a call would break one, don't make it; tell the user which rule stopped you.`;
}
