import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InstalledPersonalApp, PersonalAppsAPI } from "../../../../shared/personal-apps";
import { returnsTrackerDefinition } from "../../../../shared/personal-app-examples";
import { AppAuthor, AppRecordForm } from "../PersonalAppForms";

const app: InstalledPersonalApp = {
  id: "tracker",
  workspaceId: "workspace",
  revision: 3,
  pinned: false,
  definition: returnsTrackerDefinition,
};
const recordApi = { saveRow: vi.fn(), extract: vi.fn() };
const common = { app, api: recordApi, onSaved: vi.fn(), onCancel: vi.fn() };

describe("personal app forms", () => {
  it("offers explicit extraction for installation data and keeps a disposable preview independent of the model", () => {
    const installed = renderToStaticMarkup(<AppRecordForm {...common} />);
    expect(installed).toContain("Extract with configured model");
    expect(installed).toContain('type="file"');
    expect(installed).toContain('type="date"');
    const preview = renderToStaticMarkup(<AppRecordForm {...common} preview />);
    expect(preview).toContain("Save record");
    expect(preview).not.toContain("Extract with configured model");
    expect(preview).not.toContain('type="file"');
    expect(recordApi.extract).not.toHaveBeenCalled();
    expect(recordApi.saveRow).not.toHaveBeenCalled();
  });

  it("starts a composer request as an editable prompt and waits for an explicit preview", () => {
    const generate = vi.fn();
    const html = renderToStaticMarkup(
      <AppAuthor
        workspaceId="workspace"
        api={{ generate } as unknown as PersonalAppsAPI}
        initialPrompt="Build a language practice tracker"
        onInstalled={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(html).toContain("Build a language practice tracker");
    expect(html).toContain("Generate preview");
    expect(html).not.toContain("Install app");
    expect(generate).not.toHaveBeenCalled();
  });

  it("displays the fields, views, actions and editable name before installing a template", () => {
    const importDefinition = vi.fn();
    const html = renderToStaticMarkup(
      <AppAuthor
        workspaceId="workspace"
        api={{ importDefinition } as unknown as PersonalAppsAPI}
        template={returnsTrackerDefinition}
        onInstalled={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(html).toContain("Return by");
    expect(html).toContain("Within return window");
    expect(html).toContain("Draft return request");
    expect(html).toContain("App name");
    expect(html).toContain("Install app");
    expect(importDefinition).not.toHaveBeenCalled();
  });
});
