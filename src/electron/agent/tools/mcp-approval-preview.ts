/**
 * What an MCP tool approval shows the user. A remote MCP call (a Workday name change, a
 * ticket update) is decided on its arguments, so the card prints them exactly as they will be
 * sent instead of a generic "access the requested resource" line.
 */
export interface McpApprovalPresentation {
  description: string;
  approvalPreview?: { label: string; text: string };
}

function hasArguments(input: unknown): boolean {
  if (input === null || input === undefined) return false;
  if (typeof input === "object" && !Array.isArray(input)) return Object.keys(input).length > 0;
  return true;
}

const LINE_CHARS = 90;

/** One line of JSON, with a space after each colon and comma. */
function onOneLine(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(onOneLine).join(", ")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const entries = Object.entries(value).map(
    ([key, item]) => `${JSON.stringify(key)}: ${onOneLine(item)}`,
  );
  return entries.length > 0 ? `{ ${entries.join(", ")} }` : "{}";
}

/** JSON in which a nested value that fits on a line stays on one. */
function onFewLines(value: unknown, indent: string, before: number): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const line = onOneLine(value);
  if (indent && indent.length + before + line.length <= LINE_CHARS) return line;
  const inner = `${indent}  `;
  const items = Array.isArray(value)
    ? value.map((item) => inner + onFewLines(item, inner, 0))
    : Object.entries(value).map(([key, item]) => {
        const name = `${JSON.stringify(key)}: `;
        return inner + name + onFewLines(item, inner, name.length);
      });
  if (items.length === 0) return line;
  const [open, close] = Array.isArray(value) ? "[]" : "{}";
  return `${open}\n${items.join(",\n")}\n${indent}${close}`;
}

/**
 * The arguments as they will be sent. The card folds a long text after a few lines, so brackets
 * don't get lines of their own where they can share one: the content is seen first.
 */
function argumentsText(input: unknown): string {
  const plain = JSON.stringify(input, null, 2);
  try {
    // Parsed back, so that what is shown is what is sent.
    return onFewLines(JSON.parse(plain), "", 0);
  } catch {
    return plain;
  }
}

/**
 * A costed call (a tool that spends the vendor's credits) puts its estimate and the task's
 * spend above the arguments, so the price is the first thing on the card.
 */
export function withMcpCostLines(
  preview: { label: string; text: string } | undefined,
  costLines: readonly string[],
): { label: string; text: string } | undefined {
  if (costLines.length === 0) return preview;
  const cost = costLines.join("\n");
  if (!preview) return { label: "Cost", text: cost };
  return { label: `Cost and ${preview.label.toLowerCase()}`, text: `${cost}\n\n${preview.text}` };
}

/** The person's own rules for the connector go first on the card, to check the call against. */
export function withMcpRules(
  preview: { label: string; text: string } | undefined,
  rules: string | undefined,
): { label: string; text: string } | undefined {
  const lines = (rules ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return preview;
  const text = `Your rules for this connector:\n${lines.map((line) => `- ${line}`).join("\n")}`;
  if (!preview) return { label: "Your rules", text };
  return {
    label: `Your rules and ${preview.label.toLowerCase()}`,
    text: `${text}\n\n${preview.text}`,
  };
}

export function buildMcpApprovalPresentation(
  toolName: string,
  serverName: string,
  input: unknown,
  costLines: readonly string[] = [],
  rules?: string,
): McpApprovalPresentation {
  const target = `Allow ${toolName} to call ${serverName}`;
  const check = rules?.trim() ? " Check it against your rules for this connector." : "";
  if (!hasArguments(input)) {
    const approvalPreview = withMcpRules(withMcpCostLines(undefined, costLines), rules);
    return {
      description: `${target} with no arguments?${check}`,
      ...(approvalPreview ? { approvalPreview } : {}),
    };
  }
  let text: string;
  try {
    text = argumentsText(input);
  } catch {
    text = String(input);
  }
  return {
    description: `${target} with the arguments shown below?${check}`,
    approvalPreview: withMcpRules(withMcpCostLines({ label: "Arguments", text }, costLines), rules),
  };
}
