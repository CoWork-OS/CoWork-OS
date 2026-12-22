/** Salesforce catalogs contain per-object URL templates, and describe responses
 * include child relationships, layouts and picklists. Keep full MCP responses
 * for API consumers, but send a name index to the model for large discovery
 * reads. Preserve the envelope, including any connector warnings. */
export function compactSalesforceMetadata(tool: string, text: string): string {
  const catalog = tool === "salesforce.list_objects";
  if ((!catalog && tool !== "salesforce.describe_object") || text.length <= 16000) return text;
  try {
    const result = JSON.parse(text);
    if (result?.ok !== true || result.error) return text;
    const data = result.data;
    const rows = catalog ? data?.sobjects : data?.fields;
    if (!Array.isArray(rows) || !rows.every((row) => typeof row?.name === "string")) return text;
    const names = rows.map((row) => row.name);
    const index = catalog
      ? {
          namePrefix: data.namePrefix,
          objectNames: names,
          detail: "Use namePrefix or describe_object for details.",
        }
      : {
          name: data.name,
          label: data.label,
          fieldNames: names,
          detail: "Use fields to request individual definitions.",
        };
    const compact = JSON.stringify({ ...result, data: index });
    return compact.length < text.length ? compact : text;
  } catch {
    return text;
  }
}
