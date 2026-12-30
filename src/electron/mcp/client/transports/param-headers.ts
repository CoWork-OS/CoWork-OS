/**
 * Streamable HTTP routing headers (SEP-2243): the value encoding shared by
 * `Mcp-Name` and `Mcp-Param-{Name}`, and the `x-mcp-header` annotations that
 * mirror tool and event arguments into `Mcp-Param-{Name}` headers.
 */

export type ParamHeaderBinding = { path: string[]; header: string };

const HEADER_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// An annotation is valid only on a property reached from the root through `properties` alone.
const UNREACHABLE_KEYWORDS = new Set([
  "items",
  "prefixItems",
  "additionalItems",
  "contains",
  "additionalProperties",
  "patternProperties",
  "propertyNames",
  "unevaluatedItems",
  "unevaluatedProperties",
  "oneOf",
  "anyOf",
  "allOf",
  "not",
  "if",
  "then",
  "else",
  "dependentSchemas",
  "$defs",
  "definitions",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Plain visible ASCII is sent as-is; anything else is carried as `=?base64?…?=`. */
export function encodeHeaderValue(value: string): string {
  const plain =
    value === value.trim() &&
    /^[\x20-\x7e]*$/.test(value) &&
    !(value.startsWith("=?base64?") && value.endsWith("?="));
  return plain ? value : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function declaresHeader(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(declaresHeader);
  return isRecord(node) && ("x-mcp-header" in node || Object.values(node).some(declaresHeader));
}

/** The `x-mcp-header` bindings an input schema declares, or null when one breaks the transport's rules. */
export function paramHeaderBindings(schema: unknown): ParamHeaderBinding[] | null {
  const bindings: ParamHeaderBinding[] = [];
  const visit = (node: unknown, path: string[]): boolean => {
    if (!isRecord(node)) return true;
    const header = node["x-mcp-header"];
    if (header !== undefined) {
      if (path.length === 0 || typeof header !== "string" || !HEADER_TOKEN.test(header))
        return false;
      if (node.type !== "string" && node.type !== "integer" && node.type !== "boolean")
        return false;
      if (bindings.some((binding) => binding.header.toLowerCase() === header.toLowerCase()))
        return false;
      bindings.push({ path, header });
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "properties" && isRecord(value)) {
        if (!Object.entries(value).every(([name, child]) => visit(child, [...path, name])))
          return false;
      } else if (UNREACHABLE_KEYWORDS.has(key) && declaresHeader(value)) {
        return false;
      }
    }
    return true;
  };
  return visit(schema, []) ? bindings : null;
}

/** One `Mcp-Param-{Name}` header per binding whose argument has a value. */
export function paramHeaders(
  bindings: ParamHeaderBinding[],
  args: unknown,
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const { path, header } of bindings) {
    let value: unknown = args;
    for (const key of path) value = isRecord(value) ? value[key] : undefined;
    if (typeof value === "string") headers[`Mcp-Param-${header}`] = encodeHeaderValue(value);
    else if (
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isSafeInteger(value))
    ) {
      headers[`Mcp-Param-${header}`] = String(value);
    }
  }
  return headers;
}
