import { useState } from "react";
import { createRoot } from "react-dom/client";
import JSZip from "jszip";
import { Onboarding } from "../../../src/renderer/components/Onboarding/Onboarding";
import { FirstTaskSubmission } from "../../../src/renderer/components/Onboarding/first-task-submission";
import { ProjectPanel } from "../../../src/renderer/components/calm/ProjectPanel";
import "../../../src/renderer/styles/index.css";
import "../../../src/renderer/styles/calm-theme.css";

const workspace = { id: "workspace", name: "Northwind", path: "/fixture", createdAt: 1 };
const route = location.pathname;
const gate = FirstTaskSubmission.forWindow();
const submissions = new Set(gate.draft ? [gate.draft.submissionId] : []);
let attempts = gate.draft ? 1 : 0;
const access = Promise.withResolvers();
const pendingSave = Promise.withResolvers();
const starts = [];

function Wizard() {
  const [draft, setDraft] = useState(gate.draft);
  const [state, setState] = useState("start");
  const complete = async (_done, action) => {
    const command = gate.begin(action);
    if (!command) {
      setState(action.kind);
      return;
    }
    setState("sending");
    await gate.dispatch(command, {
      currentWorkspace: () => workspace,
      temporaryWorkspace: async () => null,
      create: async () => {
        submissions.add(command.submissionId);
        attempts++;
        // Keep the first request ID as if the host had committed it but the reply was lost.
        if (attempts === 1) throw new Error("Lost acknowledgement");
        return true;
      },
      onSuccess: () => setState("success"),
      onFailure: (draft) => {
        setDraft(draft);
        setState("start");
      },
    });
  };
  return state === "start" ? (
    <Onboarding
      key={draft?.submissionId}
      onComplete={complete}
      workspaceId={workspace.id}
      initialDraft={draft}
    />
  ) : (
    <output>
      {state} attempts {attempts}, submissions {submissions.size}
    </output>
  );
}

const project = {
  id: "project",
  workspaceId: workspace.id,
  name: "Spring release",
  goal: "Prepare the release brief.",
};
const task = {
  key: "brief",
  title: "Write launch brief",
  output: "A release brief",
  check: "Check the release date and audience.",
  instructions: "Write the release brief.",
  delivery: { version: 1, kind: "file", path: "brief.md", contains: "# Launch" },
  dependsOn: [],
};
const plan = { id: "plan", projectId: project.id, revision: 1, goal: project.goal, tasks: [task] };
async function officeFixture(extension) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  if (extension === "docx") {
    zip.file(
      "word/document.xml",
      '<w:document xmlns:w="urn:word"><w:p><w:r><w:t>Verified Word brief</w:t></w:r></w:p></w:document>',
    );
  } else if (extension === "pptx") {
    zip.file(
      "ppt/presentation.xml",
      '<p:presentation xmlns:p="urn:ppt" xmlns:r="urn:rel"><p:sldId id="7" r:id="rId7"/></p:presentation>',
    );
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      '<Relationships><Relationship Id="rId7" Target="slides/slide2.xml"/></Relationships>',
    );
    zip.file(
      "ppt/slides/slide2.xml",
      '<slide xmlns:a="urn:text"><a:p><a:r><a:t>Verified slide brief</a:t></a:r></a:p></slide>',
    );
  } else {
    zip.file(
      "xl/workbook.xml",
      '<workbook xmlns:r="urn:rel"><sheet name="Budget" r:id="rId8"/></workbook>',
    );
    zip.file(
      "xl/_rels/workbook.xml.rels",
      '<Relationships><Relationship Id="rId8" Target="/xl/worksheets/sheet8.xml"/></Relationships>',
    );
    zip.file("xl/sharedStrings.xml", "<sst><si><t>Water</t></si></sst>");
    zip.file(
      "xl/worksheets/sheet8.xml",
      '<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="B1"><f>SUM(7,8)</f><v>15</v></c><c r="C1" t="inlineStr"><is><t>Current total</t></is></c></row></worksheet>',
    );
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
const office = ["docx", "xlsx", "pptx"].find((ext) => route === "/" + ext);
const pdf = route === "/pdf" || route === "/pdf-large";
const original = pdf
  ? "%PDF-1.7\nSynthetic drawing fixture\n%%EOF"
  : office
    ? await officeFixture(office)
    : "# Launch brief\n\n**Date** · 12 March\n\n## Audience\n\nProduct leads and release teams.\n\n![External photo](https://example.invalid/pixel)\n\n[Reference](https://example.invalid/brief)";
let current = original;
const bytes = (text) => (typeof text === "string" ? new TextEncoder().encode(text) : text);
const sha = async (text) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(text))), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
const history = [];
const runId = "7d5059ff-d72a-4362-b58f-02f6493b98b7";
window.projectCalls = [];
const installedClaude = route === "/installed" ? {
  enabled: true, newSession: { chosen: true },
  status: { installed: true, supported: true, signedIn: true, method: "claude_account", checkedAt: Date.now() },
  limits: {
    state: "available", checkedAt: Date.now() - 120000,
    windows: [{ kind: "session", percent: 86, severity: "warning", resetsAt: Date.now() + 3600000 }],
  },
} : null;
window.electronAPI = {
  getLLMConfigStatus: async () => {
    if (route === "/slow") await access.promise;
    return {
      providers: [{ type: "openai", configured: route !== "/setup" }],
      currentProvider: "openai",
      currentModel: "fixture-model",
    };
  },
  getClaudeCodeState: async () => installedClaude,
  checkClaudeCode: async () => installedClaude,
  setClaudeCodeEnabled: async () => { throw new Error("Unexpected agent change"); },
  getConnectedAgents: async () => ({
    agents: [],
    chosen: null,
    programs: installedClaude ? [{ program: "opencode", installed: true }] : [],
  }),
  checkCodexSignIn: async () => (route === "/projects" || installedClaude ? "chatgpt" : "none"),
  listInstalledAgents: async () => (route === "/projects" || installedClaude ? ["claude", "codex"] : []),
  findProjects: async (request) => {
    window.projectCalls.push(request);
    return {
      projects: [
        {
          path: "/work/app",
          name: "app",
          remote: "example.invalid/acme/app",
          lastUsedAt: Date.now(),
          agents: ["claude"],
        },
        { path: "/work/old", name: "old", lastUsedAt: 1, agents: ["codex"] },
      ],
      alreadyAdded: 0,
      incomplete: false,
      usage: [
        {
          agent: "codex",
          sessionsLastWeek: 3,
          limits: [{ windowMinutes: 10080, percent: 40, recordedAt: Date.now() }],
        },
      ],
    };
  },
  addFoundProjects: async (request) => {
    window.projectCalls.push(request);
    if (window.projectCalls.length === 2) throw new Error("That folder is gone.");
    return ["app"];
  },
  getOllamaModels: async () => [],
  getOpenAICompatibleModels: async () => [],
  getVoiceSettings: async () => ({}),
  getWorkspaceProject: async (id) =>
    id !== workspace.id
      ? null
      : {
          project,
          plan,
          run: { id: runId },
          runPlan: plan,
          phase: "ready_for_review",
          runStatus: "completed",
          counts: { done: 1 },
          tasks: [{ ...task, state: "done", label: "Done", taskId: "t" }],
          decisions: [],
          deliverables: [
            {
              runId,
              taskKey: task.key,
              taskId: "t",
              artifactId: "f",
              path: pdf ? "brief.pdf" : office ? "brief." + office : "brief.md",
              sha256: await sha(original),
            },
          ],
        },
  saveWorkspaceProjectPlan: async (input) => {
    await pendingSave.promise;
    return { ...plan, ...input, id: "next", revision: 2 };
  },
  startWorkspaceProject: async (input) => {
    starts.push(input);
  },
  previewProjectRevision: async (ref) => {
    const digest = await sha(current);
    const matches = (ref.reviewSha256 ?? ref.sha256) === digest;
    return {
      changed: digest !== ref.sha256,
      reviewedSha256: digest,
      history: [...history],
      check: task.check,
      ...(matches ? { content: { bytes: bytes(current), reviewId: crypto.randomUUID() } } : {}),
    };
  },
  acceptProjectRevision: async (ref) => {
    if (ref.reviewedSha256 !== (await sha(current)))
      throw new Error("The file changed after preview.");
    const record = { reviewedSha256: ref.reviewedSha256, acceptedAt: Date.now() };
    history.unshift(record);
    if (!office) current = original.replace("12 March", "13 March");
    return record;
  },
};
if (route === "/slow")
  document.addEventListener("keydown", (event) => {
    if (event.key === "F8") access.resolve();
  });

function ProjectFixture() {
  const [selected, setSelected] = useState(workspace);
  const [status, setStatus] = useState("");
  return (
    <>
      <button onClick={() => setSelected({ ...workspace, id: "other", name: "Contoso" })}>
        Switch folder
      </button>
      <button onClick={() => setSelected(workspace)}>Return to Northwind</button>
      <button
        onClick={() => {
          pendingSave.resolve();
          setTimeout(() => setStatus(`${starts.length} starts after saving`), 0);
        }}
      >
        Finish save
      </button>
      <output>{status}</output>
      <ProjectPanel workspace={selected} onOpenTask={() => {}} />
    </>
  );
}
createRoot(document.getElementById("root")).render(
  route === "/project" || office || pdf ? <ProjectFixture /> : <Wizard />,
);
