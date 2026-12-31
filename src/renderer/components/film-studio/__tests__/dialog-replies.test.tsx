import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioActions } from "../../../state/film-studio-store";
import { FrameClock } from "../cut-playback";
import { NewFilmDialog } from "../NewFilmDialog";
import { NoteList } from "../NoteList";
import { ShotDialog } from "../ShotDialog";
import { SignInDialog } from "../SignInDialog";
import { unsavedTexts } from "../unsaved-text";
import { filmSnapshot, machinesSnapshot } from "./fixtures";

// No DOM in renderer tests. Capture the real handlers and run the form's layout cleanup on close.
const form = vi.hoisted(() => ({
  cleanups: [] as Array<() => void>,
  submit: undefined as (() => void) | undefined,
  check: undefined as (() => void) | undefined,
  sendNotes: undefined as (() => void) | undefined,
}));
vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useLayoutEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) form.cleanups.push(cleanup);
  },
}));
vi.mock("../primitives", async (load) => ({
  ...(await load<typeof import("../primitives")>()),
  Dialog: ({ footer, onSubmit }: { footer: ReactNode; onSubmit?: () => void }) => {
    form.submit = onSubmit;
    return footer;
  },
  Button: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: (event?: { detail: number }) => void;
  }) => {
    if (children === "Check again") form.check = onClick;
    if (typeof children === "string" && children.startsWith("Send ")) {
      form.sendNotes = () => onClick?.({ detail: 1 });
    }
    return null;
  },
}));

function close() {
  for (const cleanup of form.cleanups.splice(0)) cleanup();
  form.sendNotes = form.check = form.submit = undefined;
}

afterEach(close);

const actionsFor = (value: unknown): StudioActions => ({
  request: vi.fn(async () => ({ ok: true, value })) as unknown as StudioActions["request"],
  clearError: vi.fn(),
  isPending: () => false,
  errorOf: () => null,
});

describe("Studio dialog replies", () => {
  it.each([true, false])(
    "a project save navigates only while its form is open (%s)",
    async (open) => {
      const onDone = vi.fn();
      const actions = actionsFor({ kind: "general", id: "created" });
      renderToStaticMarkup(
        <NewFilmDialog
          projectMode
          initialFolder={{ workspaceId: "w", workspaceName: "Draft", folder: "" }}
          actions={actions}
          onClose={close}
          onDone={onDone}
        />,
      );
      form.submit!();
      if (!open) close();
      await Promise.resolve();
      expect(actions.request).toHaveBeenCalledOnce();
      expect(onDone).toHaveBeenCalledTimes(open ? 1 : 0);
    },
  );

  it.each([true, false])("a new shot selects itself only in its live form (%s)", async (open) => {
    const { film, shots } = filmSnapshot();
    const actions = actionsFor({ id: "created" });
    const onSaved = vi.fn();
    renderToStaticMarkup(
      <ShotDialog film={film} shots={shots} actions={actions} onClose={close} onSaved={onSaved} />,
    );
    form.submit!();
    if (!open) close();
    await Promise.resolve();
    expect(actions.request).toHaveBeenCalledWith(
      "shot-save:new:" + film.id,
      "shots.save",
      expect.objectContaining({ filmId: film.id }),
    );
    expect(onSaved).toHaveBeenCalledTimes(open ? 1 : 0);
  });

  it("cannot send the old cut note after a failed edit and a return to the cut", async () => {
    const snapshot = filmSnapshot();
    const note = snapshot.notes[0];
    const key = "note-body:" + note.id;
    const actions = actionsFor({});
    unsavedTexts.type(key, "Corrected feedback");
    try {
      await unsavedTexts.leave(key, note.body, async () => false);
      const html = renderToStaticMarkup(
        <NoteList
          snapshot={snapshot}
          cut={snapshot.cuts[0]}
          notes={snapshot.notes}
          clock={new FrameClock()}
          still={false}
          actions={actions}
          onShow={vi.fn()}
          onWrite={vi.fn()}
        />,
      );
      expect(html).toContain(">Corrected feedback</textarea>");
      expect(html).toContain("Try again");
      form.sendNotes!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(actions.request).not.toHaveBeenCalled();
      await unsavedTexts.leave(key, note.body, async () => true);
      form.sendNotes!();
      await vi.waitFor(() => expect(actions.request).toHaveBeenCalledOnce());
      expect(actions.request).toHaveBeenCalledWith(
        "notes-send:" + note.cutId,
        "notes.send",
        expect.objectContaining({ cutId: note.cutId }),
      );
    } finally {
      unsavedTexts.type(key, null);
    }
  });

  it("submits the project version that populated the form", async () => {
    const film = filmSnapshot().film;
    const actions = actionsFor(film);
    renderToStaticMarkup(
      <NewFilmDialog film={film} actions={actions} onClose={close} onDone={vi.fn()} />,
    );
    form.submit!();
    await Promise.resolve();
    expect(actions.request).toHaveBeenCalledWith(
      "film-save:" + film.id,
      "projects.save",
      expect.objectContaining({ id: film.id, expectedUpdatedAt: film.updatedAt }),
    );
  });

  it("a late sign-in check cannot reselect an account after closing or changing it", async () => {
    const { accounts, machines } = machinesSnapshot();
    const account = accounts.find((entry) => entry.id === "account-codex")!;
    const onSaved = vi.fn();
    const check = (answer: typeof account) => {
      const actions = actionsFor(answer);
      renderToStaticMarkup(
        <SignInDialog
          account={account}
          accounts={accounts}
          machines={machines}
          actions={actions}
          onClose={close}
          onSaved={onSaved}
        />,
      );
      form.check!();
      expect(actions.request).toHaveBeenCalledOnce();
    };
    check(account);
    close();
    await Promise.resolve();
    expect(onSaved).not.toHaveBeenCalled();
    check({ ...account, configDir: ".other" });
    await Promise.resolve();
    expect(onSaved).not.toHaveBeenCalled();
    close();
    check(account);
    await Promise.resolve();
    expect(onSaved).toHaveBeenCalledWith(account);
  });
});
