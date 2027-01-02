import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  describeScheduledModel,
  ScheduledTaskModelField,
  type ScheduledModelChoice,
} from "../ScheduledTaskModelField";

const html = (value?: ScheduledModelChoice) =>
  renderToStaticMarkup(<ScheduledTaskModelField value={value} onChange={() => {}} />);

it("offers only the default until a provider is chosen", () => {
  expect(html()).toContain("Default model");
  expect(html()).not.toContain('aria-label="Model"');
});

it("shows a saved choice before the providers have answered", () => {
  const saved = html({ providerType: "gemini", modelKey: "flash", reasoningEffort: "low" });
  expect(saved).toContain('<option value="flash" selected="">flash</option>');
  expect(saved).toContain("Low effort");
  expect(saved).not.toContain("not connected");
});

it("names the effort only when one is set", () => {
  expect(describeScheduledModel({ providerType: "gemini", modelKey: "flash" })).toBe("flash");
  expect(
    describeScheduledModel({ providerType: "gemini", modelKey: "flash", reasoningEffort: "high" }),
  ).toBe("flash · High");
});
