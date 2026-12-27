import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  BrowserGitApi,
  BrowserGitFileStatus,
  BrowserGitStatusSummary,
} from "../../../shared/host-api/git";
import type { Workspace } from "../../../shared/types";
import { changeLanguage, getLanguage } from "../../i18n";
import { createTranslator, resolveRef } from "../../i18n/catalog";
import {
  GitChangesNotice,
  GitChangesPanel,
  commitNoticeRef,
  errorMessage,
  fileStatusLabel,
  stageNoticeRef,
} from "../GitChangesPanel";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot so these tests
// exercise the same read path a mounted client re-render takes after a language change.
vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../i18n");
  return { ...actual, useLanguage: () => readLanguage() };
});

const fakeApi = {
  status: vi.fn(),
  diff: vi.fn(),
  stage: vi.fn(),
  unstage: vi.fn(),
  commit: vi.fn(),
} as unknown as BrowserGitApi;

const workspace = {
  id: "ws-1",
  name: "Project",
  path: "/work/project",
  permissions: { write: true },
} as unknown as Workspace;

function file(
  overrides: Partial<BrowserGitFileStatus> & Pick<BrowserGitFileStatus, "path">,
): BrowserGitFileStatus {
  return {
    status: " M",
    staged: false,
    unstaged: true,
    untracked: false,
    conflicted: false,
    ...overrides,
  };
}

function status(overrides: Partial<BrowserGitStatusSummary>): BrowserGitStatusSummary {
  return {
    workspaceId: "ws-1",
    isRepository: true,
    branch: "main",
    revision: "abc123",
    clean: false,
    changedFiles: 0,
    stagedChanges: 0,
    unstagedChanges: 0,
    untrackedFiles: 0,
    conflictedFiles: 0,
    files: [],
    filesTruncated: false,
    truncated: false,
    ...overrides,
  };
}

const conflictedStatus = status({
  changedFiles: 3,
  stagedChanges: 1,
  unstagedChanges: 1,
  untrackedFiles: 1,
  conflictedFiles: 1,
  files: [
    file({ path: "src/app.ts", status: "UU", unstaged: true, conflicted: true }),
    file({ path: "src/staged.ts", status: "M ", staged: true, unstaged: false }),
    file({ path: "notes.md", status: "??", unstaged: false, untracked: true }),
  ],
});

function renderPanel(
  initialStatus: BrowserGitStatusSummary | null,
  ws: Workspace | null = workspace,
) {
  vi.stubGlobal("window", { coworkBrowserGit: fakeApi });
  return renderToStaticMarkup(<GitChangesPanel workspace={ws} initialStatus={initialStatus} />);
}

afterEach(async () => {
  await changeLanguage("en");
  vi.unstubAllGlobals();
});

describe("GitChangesPanel change list with conflicts", () => {
  it("marks conflicted files and blocks committing until they are resolved", () => {
    const markup = renderPanel(conflictedStatus);

    expect(markup).toContain("Git Changes");
    expect(markup).toContain("Changes");
    expect(markup).toContain("Conflict");
    expect(markup).toContain("Resolve in desktop");
    expect(markup).toContain('title="Resolve conflicts in the desktop app first"');
    expect(markup).toContain("Staged");
    expect(markup).toContain("Untracked");
    expect(markup).toContain("Unstage");
    expect(markup).toContain("Stage");
    expect(markup).toContain("Resolve merge conflicts before committing.");
    // Paths and the branch name are data and stay untouched.
    expect(markup).toContain("src/app.ts");
    expect(markup).toContain("main");
  });

  it("renders the conflict list in Spanish with lang on the translated regions", async () => {
    await changeLanguage("es-ES");
    const markup = renderPanel(conflictedStatus);

    expect(markup).toContain("Cambios de Git");
    expect(markup).toContain("Conflicto");
    expect(markup).toContain("Resolver en la aplicación de escritorio");
    expect(markup).toContain("Resuelve los conflictos primero en la aplicación de escritorio");
    expect(markup).toContain("Preparado");
    expect(markup).toContain("Sin seguimiento");
    expect(markup).toContain("Despreparar");
    expect(markup).toContain("Resuelve los conflictos de fusión antes de confirmar.");
    expect(markup).toContain('lang="es-ES"');
    expect(markup).not.toContain("Resolve in desktop");
    // Data keeps its own text in both languages.
    expect(markup).toContain("src/app.ts");
  });
});

describe("GitChangesPanel empty result panel", () => {
  it("shows the clean working tree state", () => {
    const markup = renderPanel(status({ clean: true, branch: "main" }));

    expect(markup).toContain("Working tree clean.");
    expect(markup).toContain("Select a file to inspect its diff.");
  });

  it("shows the clean working tree state in Spanish", async () => {
    await changeLanguage("es-ES");
    const markup = renderPanel(status({ clean: true, branch: "main" }));

    expect(markup).toContain("Árbol de trabajo limpio.");
    expect(markup).toContain("Selecciona un archivo para inspeccionar su diff.");
  });

  it("asks for a project when no workspace is selected", () => {
    const markup = renderPanel(null, null);

    expect(markup).toContain("Choose a project to view its Git changes.");
  });

  it("asks for a project in Spanish when no workspace is selected", async () => {
    await changeLanguage("es-ES");
    const markup = renderPanel(null, null);

    expect(markup).toContain("Elige un proyecto para ver sus cambios de Git.");
  });
});

describe("async Git notices follow the language at completion", () => {
  it("shows a stage confirmation in Spanish when the language changes mid-operation", async () => {
    await changeLanguage("en");
    // The stage click stores a language-independent ref while the UI is in English.
    const pending = stageNoticeRef("stage", "src/app.ts");
    expect(resolveRef(getLanguage(), pending)).toBe("src/app.ts staged.");

    // The host answers after the user switched the UI to Spanish.
    await changeLanguage("es-ES");
    const markup = renderToStaticMarkup(<GitChangesNotice notice={pending} />);
    expect(markup).toContain("src/app.ts preparado.");
    expect(markup).toContain('lang="es-ES"');
    expect(markup).not.toContain("staged.");
    // The path is data and stays literal.
    expect(markup).toContain("src/app.ts");
  });

  it("shows an unstage confirmation and a commit confirmation in the new language", async () => {
    await changeLanguage("en");
    const unstage = stageNoticeRef("unstage", "notes.md");
    const commit = commitNoticeRef("abcdef1234567890");
    const plainCommit = commitNoticeRef(undefined);
    expect(resolveRef(getLanguage(), unstage)).toBe("notes.md unstaged.");
    expect(resolveRef(getLanguage(), commit)).toBe("Created commit abcdef12.");
    expect(resolveRef(getLanguage(), plainCommit)).toBe("Commit completed.");

    await changeLanguage("es-ES");
    expect(renderToStaticMarkup(<GitChangesNotice notice={unstage} />)).toContain(
      "notes.md despreparado.",
    );
    const commitMarkup = renderToStaticMarkup(<GitChangesNotice notice={commit} />);
    expect(commitMarkup).toContain("Commit abcdef12 creado.");
    // The SHA is data and keeps its exact characters.
    expect(commitMarkup).toContain("abcdef12");
    expect(renderToStaticMarkup(<GitChangesNotice notice={plainCommit} />)).toContain(
      "Commit completado.",
    );
  });

  it("keeps external error words literal and resolves only the local fallback at emit time", async () => {
    await changeLanguage("en");
    expect(errorMessage(new Error("repository changed on host"))).toBe(
      "repository changed on host",
    );
    expect(errorMessage("boom")).toBe("The repository request failed.");

    await changeLanguage("es-ES");
    expect(errorMessage(new Error("repository changed on host"))).toBe(
      "repository changed on host",
    );
    expect(errorMessage("boom")).toBe("La solicitud al repositorio falló.");
  });
});

describe("fileStatusLabel", () => {
  const conflicted = file({ path: "a.ts", conflicted: true });
  const stagedAndModified = file({ path: "b.ts", staged: true, unstaged: true });

  it("maps each file state to its label in both languages", () => {
    const en = createTranslator("en");
    const es = createTranslator("es-ES");
    expect(fileStatusLabel(conflicted, en)).toBe("Conflict");
    expect(fileStatusLabel(conflicted, es)).toBe("Conflicto");
    expect(fileStatusLabel(stagedAndModified, en)).toBe("Staged + modified");
    expect(fileStatusLabel(stagedAndModified, es)).toBe("Preparado + modificado");
    expect(fileStatusLabel(file({ path: "c.ts", untracked: true, unstaged: false }), en)).toBe(
      "Untracked",
    );
    expect(fileStatusLabel(file({ path: "d.ts" }), es)).toBe("Modificado");
  });
});
