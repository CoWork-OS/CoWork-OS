import { describe, expect, it } from "vitest";
import { pilotCaseKey } from "../pilot-case";
import type { MCPServerConfig } from "../types";

const server: MCPServerConfig = {
  id: "one",
  name: "QA",
  enabled: true,
  transport: "stdio",
  env: { SALESFORCE_INSTANCE_URL: "https://Org.example/" },
};
const sf = "salesforce.update_record";
const input = { object: "Case", id: "500000000000AaB" };
const key = (name: string, data: unknown, config = server) =>
  pilotCaseKey("workspace", config, name, data);

describe("host-bound pilot identity", () => {
  it("uses the same Salesforce id across field changes, token rotations and 15 or 18 digit forms", () => {
    const expected = key(sf, input);
    expect(expected).toMatch(/^[a-f0-9]{64}$/);
    expect(
      key(
        sf,
        {
          ...input,
          id: "500000000000aabAAU",
          object: "case",
          fields: { Status: "Changed" },
          pilotCaseKey: "ignored",
        },
        {
          ...server,
          id: "two",
          env: {
            SALESFORCE_INSTANCE_URL: "https://org.example",
            SALESFORCE_ACCESS_TOKEN: "rotated",
          },
        },
      ),
    ).toBe(expected);
    expect(key(sf, { ...input, id: input.id.toLowerCase() })).not.toBe(expected);
    expect(key(sf, { ...input, object: "Account" })).not.toBe(expected);
    expect(
      key(sf, input, { ...server, env: { SALESFORCE_INSTANCE_URL: "https://other.example" } }),
    ).not.toBe(expected);
    expect(pilotCaseKey("elsewhere", server, sf, input)).not.toBe(expected);
  });
  it("scopes shared hosts by connection or explicit account and normalizes object aliases", () => {
    const name = "hubspot.update_object";
    const target = { objectType: "tickets", id: "0042" };
    const other = { ...server, id: "two" };
    expect(key(name, target)).not.toBe(key(name, target, other));
    const env = { HUBSPOT_PORTAL_ID: "123" };
    expect(key(name, target, { ...server, env })).toBe(
      key(name, { objectType: "0-5", id: "42" }, { ...other, env }),
    );
    expect(key(name, target)).not.toBe(key(name, { ...target, objectType: "contact" }));
    const scope = { COWORK_PILOT_ACCOUNT_ID: "tenant" };
    expect(key(name, target, { ...server, env: scope })).toBe(
      key(name, target, { ...other, env: scope }),
    );
    expect(key(name, target)).not.toBe(key("zendesk.update_ticket", target));
  });
  it("normalizes Jira, Zendesk and ServiceNow targets without transferring credit between tables", () => {
    for (const [name, id, alias] of [
      ["jira.update_issue", "ops-42", "OPS-42"],
      ["zendesk.update_ticket", "00042", "42"],
    ]) {
      expect(key(name, { id })).toBeTruthy();
      expect(key(name, { id })).toBe(key(name, { id: alias }));
    }
    const sn = "servicenow.update_record";
    const sysId = "a".repeat(32);
    expect(key(sn, { table: "incident", sysId })).toBe(
      key(sn, { table: "Incident", sysId: sysId.toUpperCase() }),
    );
    expect(key(sn, { table: "incident", sysId })).not.toBe(key(sn, { table: "problem", sysId }));
  });
  it("does not guess missing or malformed identities", () => {
    for (const data of [
      null,
      {},
      { id: "42" },
      { ...input, id: " " },
      { ...input, id: 123 },
      { ...input, id: "a".repeat(15) + "999" },
    ])
      expect(key(sf, data)).toBeUndefined();
    expect(key("jira.create_issue", input)).toBeUndefined();
    expect(key("servicenow.update_record", { table: "incident", sysId: "bogus" })).toBeUndefined();
    expect(pilotCaseKey("workspace", undefined, sf, input)).toBeUndefined();
  });
});
