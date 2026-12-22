import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SalesforceTaskActions } from "../SalesforceTaskActions";
import { describe, expect, it } from "vitest";
import {
  availableSalesforceWorkflows,
  salesforceTaskPrompt,
  otherSalesforceConnections,
} from "../salesforce-task";
import { TASK_AUTOMATION_TEMPLATES } from "../task-automation-utils";

describe("Salesforce tasks", () => {
  it("only offers workflows supported by the connected org and selected objects", () => {
    const tools = ["find_records", "account_brief", "search_crm"].map((name) => ({
      name: "qa__salesforce." + name,
    }));
    expect(
      availableSalesforceWorkflows(tools, {
        SALESFORCE_ACCESS_MODE: "guided",
        SALESFORCE_GUIDED_OBJECTS: "Account",
      }).map((flow) => flow.input),
    ).toEqual(["Account name", "Name to search"]);
    expect(availableSalesforceWorkflows([])).toEqual([]);
  });
  it("keeps case numbers and the selected org in task instructions", () => {
    const [flow] = availableSalesforceWorkflows([{ name: "salesforce.find_records" }]);
    const prompt = salesforceTaskPrompt(flow, "Salesforce · QA", " 0001234 ");
    expect(prompt).toContain('"Salesforce · QA"');
    expect(prompt).toContain('"0001234"');
    expect(prompt).toContain("read tools only");
    expect(prompt).toContain("Answer in chat without creating files");
  });
  it("offers a weekday review that calls out missing coverage", () => {
    const template = TASK_AUTOMATION_TEMPLATES.find((item) => item.id === "salesforce-review");
    expect(template?.schedulePreset).toBe("weekdays");
    expect(template?.prompt).toContain("unavailable, excluded, partial and truncated");
  });
});

describe("Salesforce launcher", () => {
  it("renders connected work without exposing saved authentication fields", () => {
    const token = crypto.randomUUID();
    const config = {
      name: "Salesforce · QA",
      env: {
        SALESFORCE_ACCESS_TOKEN: token,
        SALESFORCE_INSTANCE_URL: "https://example.my.salesforce.com",
        SALESFORCE_ACCESS_MODE: "guided",
        SALESFORCE_GUIDED_OBJECTS: "Case",
      },
    };
    const render = (tools: { name: string }[]) =>
      renderToStaticMarkup(
        createElement(SalesforceTaskActions, {
          config,
          tools,
          onStart: () => {},
          onAdd: () => {},
          busy: false,
        }),
      );
    expect(render([])).not.toContain("Start task");
    const html = render([{ name: "salesforce.find_records" }, { name: "salesforce.attention" }]);
    expect(html).toContain("Triage a case");
    expect(html).toContain("Case number");
    expect(html).toContain("Review items needing attention");
    expect(html).not.toContain("Prepare an account brief");
    expect(html).not.toContain(token);
  });
  it("turns off other Salesforce servers only, including disconnected installations", () => {
    const rows = ["primary", "qa", "training"].map((id) => ({
      connector: { key: "salesforce" },
      config: { id },
    }));
    rows.push({ connector: { key: "jira" }, config: { id: "project" } });
    expect(otherSalesforceConnections(rows, "qa")).toEqual(["primary", "training"]);
  });
});
