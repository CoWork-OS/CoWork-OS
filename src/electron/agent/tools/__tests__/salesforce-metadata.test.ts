import { expect, it } from "vitest";
import { compactSalesforceMetadata } from "../salesforce-metadata";

it("keeps all object and field names, labels and warnings in large discovery reads", () => {
  const rows = [{ name: "One", urls: "x".repeat(18000) }, { name: "Two" }];
  const envelope = { ok: true, meta: { apiVersion: "60.0" }, warnings: ["Missing field"] };
  const catalog = JSON.stringify({ ...envelope, data: { sobjects: rows } });
  const schema = JSON.stringify({
    ...envelope,
    data: { name: "Item__c", label: "Item", fields: rows },
  });
  expect(JSON.parse(compactSalesforceMetadata("salesforce.list_objects", catalog))).toMatchObject({
    ...envelope,
    data: { objectNames: ["One", "Two"] },
  });
  expect(JSON.parse(compactSalesforceMetadata("salesforce.describe_object", schema))).toMatchObject(
    { ...envelope, data: { name: "Item__c", label: "Item", fieldNames: ["One", "Two"] } },
  );
  expect(compactSalesforceMetadata("salesforce.get_record", schema)).toBe(schema);
  for (const raw of [
    catalog.slice(0, -1),
    catalog.replace("true", "false"),
    catalog.replace("urls", "error").replace("name", "key"),
    JSON.stringify({ ...envelope, data: { sobjects: [{ name: "One" }] } }),
  ]) {
    expect(compactSalesforceMetadata("salesforce.list_objects", raw)).toBe(raw);
  }
});
