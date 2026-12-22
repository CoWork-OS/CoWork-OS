import {
  salesforceAttentionInstruction as attentionInstruction,
  salesforceReviewRules as reviewRules,
  salesforceMorningReview,
} from "../../shared/salesforce";
export { salesforceMorningReview };

export const salesforceWorkflows = [
  {
    name: "Prepare an account brief",
    tools: ["find_records", "account_brief"],
    input: "Account name",
    instruction:
      "Find the Account by name with find_records. If there is one clear match, use account_brief to prepare meeting notes with stakeholders, open deals, support issues and next actions.",
  },
  {
    name: "Triage a case",
    tools: ["find_records"],
    input: "Case number",
    instruction:
      "Look up the exact Case number with find_records, preserving leading zeros. Summarize status, priority, escalation and owner. Suggest a next step and flag what still needs investigation.",
  },
  {
    name: "Find CRM records",
    tools: ["search_crm"],
    input: "Name to search",
    instruction:
      "Use search_crm to find matching records and group them by object. Show distinguishing details for similar names.",
  },
  {
    name: "Review items needing attention",
    tools: ["attention"],
    input: "",
    instruction: attentionInstruction,
  },
];

export function salesforceTaskPrompt(
  workflow: (typeof salesforceWorkflows)[number],
  name: string,
  value: string,
) {
  return [
    "Use only the Salesforce connection " + JSON.stringify(name) + " for CRM data.",
    workflow.instruction,
    reviewRules,
    workflow.input && workflow.input + " = " + JSON.stringify(value.trim()),
  ]
    .filter(Boolean)
    .join(" ");
}

export function availableSalesforceWorkflows(
  tools: Array<{ name: string }>,
  env?: Record<string, string>,
) {
  const objects =
    env?.SALESFORCE_ACCESS_MODE === "guided"
      ? env.SALESFORCE_GUIDED_OBJECTS?.split(",").map((key) => key.trim())
      : undefined;
  return salesforceWorkflows.filter(
    (flow) =>
      (flow.input !== "Case number" || !objects || objects.includes("Case")) &&
      flow.tools.every((key) =>
        tools.some(
          (tool) => tool.name === "salesforce." + key || tool.name.endsWith("__salesforce." + key),
        ),
      ),
  );
}

export function otherSalesforceConnections(
  rows: Array<{ connector: { key: string }; config?: { id: string } }>,
  selectedId: string,
) {
  return rows.flatMap(({ connector, config }) =>
    connector.key === "salesforce" && config && config.id !== selectedId ? [config.id] : [],
  );
}
