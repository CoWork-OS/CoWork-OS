import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STUDIO_LEAD, type StudioProject } from "../../../../shared/studio";
import type { StudioActions } from "../../../state/film-studio-store";
import type { ProjectFolder } from "../NewFilmDialog";
import { defaultLeadSource } from "../agent-runtime";
import {
  forgetUnfinishedProject,
  keepUnfinishedProject,
  NewProjectDialog,
} from "../NewProjectDialog";
import { projectNameFrom, startProject, type ProjectStart } from "../start-project";
import type { AgentSourcesRead } from "../use-agent-sources";

const reads = vi.hoisted(() => ({ sources: null as unknown, models: null as unknown }));
vi.mock("react-dom", async (load) => ({
  ...(await load<typeof import("react-dom")>()),
  createPortal: (children: ReactNode) => children,
}));
vi.mock("../use-agent-sources", async (load) => ({
  ...(await load<typeof import("../use-agent-sources")>()),
  useAgentSources: () => reads.sources,
  useProviderModels: () => reads.models,
}));

const noop = () => undefined;
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const provider = (type: string, configured = true) => ({ type, name: type, configured });
const sources = (change: Partial<AgentSourcesRead> = {}): AgentSourcesRead =>
  ({
    claude: { enabled: false },
    agents: { agents: [], programs: [], chosen: null },
    providers: {
      currentProvider: "gemini",
      currentModel: "gemini-pro",
      providers: [provider("openai"), provider("gemini")],
    },
    error: null,
    loading: false,
    retry: noop,
    ...change,
  }) as unknown as AgentSourcesRead;
const codex = {
  id: "0b7f4c1e-0000-4000-8000-000000000001",
  program: "codex-acp",
  name: "Codex ACP",
  enabled: true,
  variables: [],
  status: { state: "ready", signIn: [] },
  options: [],
  choices: {},
};
const noProviders = { currentProvider: "openai", currentModel: "", providers: [] };

beforeEach(() => {
  reads.sources = sources();
  reads.models = {
    models: [{ key: "gemini-pro", displayName: "Gemini Pro" }],
    error: null,
    retry: noop,
  };
});

describe("projectNameFrom", () => {
  it.each([
    ["Write a guide to trains. Keep it short.", "Write a guide to trains"],
    ["  Compare batteries\nUse three sources", "Compare batteries"],
    ["Release v2.5 of the app", "Release v2.5 of the app"],
    ["1. Write a guide\n2. Print it", "Write a guide"],
    ["Dr. Smith needs a report. Two pages.", "Dr. Smith needs a report"],
    ["", ""],
  ])("%j", (goal, name) => expect(projectNameFrom(goal)).toBe(name));

  it("ends a long name on a whole word", () => {
    const name = projectNameFrom("word ".repeat(40));
    expect(name.length).toBeLessThanOrEqual(61);
    expect(name).toMatch(/word…$/);
  });
});

describe("startProject", () => {
  const project = { id: "p1", name: "Guide", kind: "general" } as StudioProject;
  const plan: ProjectStart = {
    goal: " Write a guide. ",
    kind: "general",
    folder: null,
    lead: { runtime: { kind: "provider", providerType: "gemini", modelKey: "gemini-pro" } },
  };
  const actionsWith = (seat: unknown) => {
    const request = vi.fn(async (_key: string, method: string, _input: unknown) =>
      method === "projects.start" ? { ok: true, value: project } : seat,
    );
    return { request, actions: { request } as unknown as StudioActions };
  };

  it("makes the project and lets its lead begin", async () => {
    const { request, actions } = actionsWith({ ok: true, value: {} });
    await expect(startProject(actions, plan, null, () => true)).resolves.toEqual({
      project,
      done: true,
    });
    expect(request.mock.calls.map(([, method, input]) => [method, input])).toEqual([
      ["projects.start", { kind: "general", name: "Write a guide", brief: "Write a guide." }],
      ["seats.add", { filmId: "p1", ...STUDIO_LEAD, runtime: plan.lead!.runtime }],
    ]);
  });

  it("makes no second project when the lead is tried again", async () => {
    const failed = actionsWith({ ok: false, error: "No key" });
    const first = await startProject(failed.actions, plan, null, () => true);
    expect(first).toEqual({ project, done: false });
    const again = actionsWith({ ok: true, value: {} });
    await startProject(again.actions, plan, first.project, () => true);
    expect(again.request.mock.calls.map(([, method]) => method)).toEqual(["seats.add"]);
  });

  it("starts no agent for a dialog that was closed", async () => {
    const { request, actions } = actionsWith({ ok: true, value: {} });
    await startProject(actions, plan, null, () => false);
    expect(request).toHaveBeenCalledOnce();
  });
});

describe("the lead's model", () => {
  it("is the one CoWork uses now, also before everything else has answered", () => {
    expect(defaultLeadSource(sources({ claude: null }))?.id).toBe("provider:gemini");
  });
  it("waits for a better choice before it takes the first one", () => {
    const providers = { ...noProviders, providers: [provider("gemini")] } as never;
    expect(defaultLeadSource(sources({ claude: null, providers }))).toBeUndefined();
    expect(defaultLeadSource(sources({ providers }))?.id).toBe("provider:gemini");
  });
  it("is never an added agent, which needs a yes to Full access", () => {
    const agents = { agents: [codex], programs: [], chosen: null } as never;
    expect(defaultLeadSource(sources({ agents, providers: noProviders as never }))).toBeNull();
  });
});

describe("New project", () => {
  afterEach(() => forgetUnfinishedProject());
  beforeEach(() => {
    vi.stubGlobal("document", { body: null, visibilityState: "visible" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const actions = {
    request: async () => ({ ok: false, error: "" }),
    isPending: () => false,
    errorOf: () => null,
    clearError: noop,
  } as unknown as StudioActions;
  const dialog = (initialFolder?: ProjectFolder) =>
    renderToStaticMarkup(
      <NewProjectDialog
        initialFolder={initialFolder}
        actions={actions}
        openSettings={noop}
        onManual={noop}
        onClose={noop}
        onDone={noop}
      />,
    );

  it("asks one question and keeps what it chose for the rest under Options", () => {
    const html = dialog();
    expect(html.match(/<textarea/g)).toHaveLength(1);
    expect(html).not.toMatch(/<input/);
    const options = html.slice(html.indexOf('class="fs-start-options"'));
    expect(options).toMatch(/^class="fs-start-options" hidden=""/);
    expect(words(options)).toMatch(/New folder .*gemini · Gemini Pro .*General .*Set it up myself/);
    expect(words(html.replace(/<div [^>]*class="fs-start-options".*?<footer/, "<footer"))).toMatch(
      /^ What do you want to get done\? Options Start $/,
    );
  });

  it("leads to Settings when no model is connected", () => {
    reads.sources = sources({ providers: noProviders as never });
    const html = dialog();
    expect(words(html)).toMatch(/An agent needs a model to work with\. .*Connect a model $/);
    expect(html).not.toMatch(/<button type="submit"[^>]*disabled/);
  });

  it("says why nothing can start when the provider has no models", () => {
    reads.models = { models: [], error: null, retry: noop };
    expect(words(dialog())).toContain("gemini offers no models. Look at it in Settings.");
    reads.models = { models: null, error: null, retry: noop };
    expect(words(dialog())).not.toContain("Reading the models");
  });

  it("keeps the folder that was chosen before a visit to Settings", () => {
    const folder = (name: string) => ({ workspaceId: name, workspaceName: name, folder: "" });
    expect(words(dialog(folder("Listed")))).toContain("In Listed");
    keepUnfinishedProject({ goal: "Plan it", kind: "general", folder: folder("Chosen") });
    const text = words(dialog(folder("Listed")));
    expect(text).toContain("In Chosen");
    expect(text).not.toContain("Listed");
  });

  it("does not say that a model is missing when an added agent is ready", () => {
    const agents = { agents: [codex], programs: [], chosen: null } as never;
    reads.sources = sources({ agents, providers: noProviders as never });
    const text = words(dialog());
    expect(text).toContain("Codex ACP needs your yes to Full access.");
    expect(text).not.toContain("Connect a model");
    expect(text).toContain("Create project");
  });
});
