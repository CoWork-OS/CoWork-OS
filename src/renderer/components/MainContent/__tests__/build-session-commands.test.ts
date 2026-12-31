import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  buildSessionCommands,
  type SessionCommandOptions,
  type SessionCommandRunner,
} from "../build-session-commands";

const everything: SessionCommandOptions = {
  taskId: "task-1",
  isBotConversation: false,
  pinned: false,
  canMutate: true,
  canFork: true,
  canOpenSideChat: true,
  canCreateRoutine: true,
  canArchive: true,
  canOpenPhoneScreen: true,
  editorTitle: "Open in Zed",
  editorShortcut: "⌘E",
  hasWorkingDirectory: true,
  hasDiagnostics: true,
};

function makeRunners() {
  const names: SessionCommandRunner[] = [
    "openInEditor",
    "rename",
    "pin",
    "archive",
    "fork",
    "sideChat",
    "routine",
    "copyMarkdown",
    "copyLink",
    "copyDirectory",
  ];
  return Object.fromEntries(names.map((name) => [name, vi.fn<() => void>()])) as Record<
    SessionCommandRunner,
    Mock<() => void>
  >;
}

const ids = (options: Partial<SessionCommandOptions>) =>
  buildSessionCommands({ ...everything, ...options }, { current: makeRunners() }).map(
    (command) => command.id,
  );

describe("buildSessionCommands", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {
      electronAPI: { renameTask: vi.fn(), toggleTaskPin: vi.fn(), archiveTask: vi.fn() },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists every action that is available", () => {
    expect(ids({})).toEqual([
      "session-find",
      "session-rename",
      "session-pin",
      "session-fork",
      "session-side-chat",
      "session-routine",
      "session-copy-markdown",
      "session-copy-link",
      "session-phone-screen",
      "session-open-in-editor",
      "session-copy-directory",
      "session-diagnostics",
      "session-archive",
    ]);
  });

  it("leaves out what is not available now", () => {
    expect(
      ids({
        canMutate: false,
        canFork: false,
        canCreateRoutine: false,
        canOpenPhoneScreen: false,
        editorTitle: "",
        hasWorkingDirectory: false,
        hasDiagnostics: false,
      }),
    ).toEqual(["session-find", "session-copy-markdown", "session-copy-link"]);
    expect(ids({ canArchive: false })).not.toContain("session-archive");
    expect(ids({ isBotConversation: true })).not.toContain("session-copy-directory");
  });

  it("runs the newest version of an action, not the one from when the list was made", () => {
    const first = makeRunners();
    const runners = { current: first };
    const commands = buildSessionCommands(everything, runners);
    const next = makeRunners();
    runners.current = next;
    commands.find((command) => command.id === "session-copy-markdown")?.run();
    expect(first.copyMarkdown).not.toHaveBeenCalled();
    expect(next.copyMarkdown).toHaveBeenCalledTimes(1);
  });
});
