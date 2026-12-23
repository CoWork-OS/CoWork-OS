import type { SalesforceFacts } from "./salesforce-facts";
import { salesforceOrigin } from "../../../shared/salesforce";
import type { ConnectorSource } from "./connector-sources";
import type { Citation } from "./types";

const reads = new Set([
  "salesforce.find_records",
  "salesforce.account_brief",
  "salesforce.work_queue",
  "salesforce.attention",
  "salesforce.search_crm",
]);

function row(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Only credit URLs projected by a guided read from the selected org. CRM text
 * and arbitrary custom field values are never parsed for links. */
export function salesforceSources(
  tool: string,
  instance: string | undefined,
  result: unknown,
  facts?: SalesforceFacts,
): ConnectorSource[] {
  const response = row(result);
  if (!reads.has(tool) || !instance || response?.isError || !Array.isArray(response?.content))
    return [];
  const text = row(response.content[0])?.text;
  if (typeof text !== "string") return [];
  let origin: string;
  let envelope: Record<string, unknown> | undefined;
  try {
    origin = salesforceOrigin(instance);
    envelope = row(JSON.parse(text));
  } catch {
    return [];
  }
  if (envelope?.ok !== true || row(envelope.meta)?.instanceUrl !== instance) return [];
  const data = row(envelope.data);
  if (!data) return [];
  const sources = new Map<string, ConnectorSource>();
  const add = (object: unknown, value: unknown, overdue = false) => {
    // Keep every returned ID for exact link checks, even when the prompt lists
    // fewer sources. A guided search is bounded to ten objects with 25 hits each.
    if (sources.size >= 250) return;
    const item = row(value);
    if (typeof object !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(object)) return;
    if (typeof item?.Id !== "string" || !/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(item.Id))
      return;
    const url = `${origin}/lightning/r/${object}/${item.Id}/view`;
    if (item.url !== url) return;
    const number = object === "Case" && typeof item.CaseNumber === "string" ? item.CaseNumber : "";
    const title = /^\d{1,30}$/.test(number) ? `Case ${number}` : `${object} ${item.Id}`;
    facts?.add(url, object, item, overdue);
    sources.set(url, { url, title, sourceLabel: "Salesforce", snippet: "" });
  };
  add("Account", data.account);
  for (const section of [data, ...(Array.isArray(data.sections) ? data.sections : [])]) {
    const group = row(section);
    if (!group) continue;
    facts?.noteSection(group, tool === "salesforce.search_crm");
    if (!Array.isArray(group.records)) continue;
    for (const record of group.records)
      add(group.object, record, group.reason === "overdue" || group.queue === "overdue");
  }
  return [...sources.values()];
}

/** A model may repeat the My Domain suffix while copying a Lightning link.
 * Require the exact task source, org, object and case-sensitive ID. */
export function repairSalesforceLinks(text: string, citations: Citation[]): string {
  if (typeof text !== "string" || !text.includes("/lightning/r/")) return text;
  const trusted = new Set(
    citations.filter((c) => c.sourceLabel === "Salesforce").map((c) => c.url),
  );
  if (!trusted.size) return text;
  const repaired = text.replace(
    /https:\/\/([a-z0-9.-]{1,253}?\.salesforce\.(?:com|mil))(\.[a-z0-9.-]{1,253})(\/lightning\/r\/\w+\/[a-zA-Z0-9]+\/view)(?=[\s)>\]]|$)/g,
    (original, host: string, repeated: string, path: string) => {
      const url = `https://${host}${path}`;
      return host.endsWith(repeated) && trusted.has(url) ? url : original;
    },
  );
  // Never guess a different ID. If an answer copied the wrong ID for an
  // observed org and object, separate the claim from the available sources.
  return repaired.replace(
    /\[([^[\]\n]{1,250})\]\((https:\/\/[a-z0-9.-]{1,253}\/lightning\/r\/\w+\/)([a-zA-Z0-9]+)\/view\)/g,
    (original, label: string, prefix: string, id: string) => {
      if (trusted.has(prefix + id + "/view")) return original;
      const matches = citations.filter(
        (source) => source.sourceLabel === "Salesforce" && source.url.startsWith(prefix),
      );
      if (!matches.length) return original;
      const references = matches
        .slice(0, 3)
        .map((source) => `[${source.index}]`)
        .join(" ");
      return `${label} (unverified link removed, Salesforce results ${references})`;
    },
  );
}
