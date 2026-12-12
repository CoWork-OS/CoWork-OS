import { describe, expect, it, vi } from "vitest";
import { createEmptyComposerDraft } from "../../../../shared/composer-drafts";
import {
  readTaskConnectorSelection,
  withTaskConnectorSelection,
} from "../task-connector-submission";

const draft = createEmptyComposerDraft({ scope: "local", workspaceId: "workspace-a" });
const submission = {
  workspaceId: draft.workspaceId,
  currentDraft: draft,
  supported: true,
  isCurrentOwner: () => true,
};

describe("first-turn connector selection", () => {
  it("uses the restored owner and revision and freezes its list before attachments are prepared", async () => {
    const restored = { ...draft, revision: 6, connectorsOff: ["calendar"] };
    const snapshot = await readTaskConnectorSelection({
      ...submission,
      readDraft: async () => restored,
    });
    restored.connectorsOff.push("mail");
    expect(snapshot.draft?.revision).toBe(6);
    expect(snapshot.connectorsOff).toEqual(["calendar"]);
    expect(
      withTaskConnectorSelection(
        {
          executionMode: "plan",
          agentConfig: { connectorsOff: ["drive"] },
        },
        snapshot.connectorsOff,
      ),
    ).toEqual({
      executionMode: "plan",
      agentConfig: { connectorsOff: ["drive", "calendar"] },
    });
  });

  it("preserves a normal creation request when the draft uses the defaults", async () => {
    const snapshot = await readTaskConnectorSelection({ ...submission, supported: false });
    const options = { collaborativeMode: true };
    expect(withTaskConnectorSelection(options, snapshot.connectorsOff)).toBe(options);
    expect(withTaskConnectorSelection(undefined, [])).toBeUndefined();
  });

  it("keeps the task unstarted until its saved choices can be read", async () => {
    const restore = vi
      .fn()
      .mockRejectedValueOnce(new Error("host unavailable"))
      .mockResolvedValueOnce({ ...draft, connectorsOff: ["mail"] });
    await expect(readTaskConnectorSelection({ ...submission, readDraft: restore })).rejects.toThrow(
      "Try sending again",
    );
    await expect(
      readTaskConnectorSelection({ ...submission, readDraft: restore }),
    ).resolves.toMatchObject({
      connectorsOff: ["mail"],
    });
  });

  it("rejects a host that cannot enforce this draft’s exclusions", async () => {
    await expect(
      readTaskConnectorSelection({
        ...submission,
        supported: false,
        currentDraft: { ...draft, connectorsOff: ["mail"] },
      }),
    ).rejects.toThrow("Update the desktop host");
  });

  it.each([
    { workspaceId: "workspace-b" },
    { surface: "side-chat" as const },
    { taskId: "previous-task" },
    { remoteDeviceId: "remote" },
  ])("rejects another draft owner (%o)", async (owner) => {
    await expect(
      readTaskConnectorSelection({
        ...submission,
        readDraft: async () => ({ ...draft, ...owner }),
      }),
    ).rejects.toThrow("active draft changed");
  });

  it("detects navigation both during restoration and before creation", async () => {
    let active = true;
    const options = { ...submission, isCurrentOwner: () => active };
    const snapshot = await readTaskConnectorSelection(options);
    active = false;
    expect(snapshot.isCurrentOwner()).toBe(false);
    await expect(readTaskConnectorSelection(options)).rejects.toThrow("active draft changed");
  });

  it("allows restoration to advance the accepted revision for the same submitted message", async () => {
    const restored = { ...draft, revision: 14, text: "Send", connectorsOff: ["mail"] };
    const selection = await readTaskConnectorSelection({
      ...submission,
      readDraft: async () => restored,
      message: { text: "Send", attachmentRefIds: [] },
    });
    expect(selection.draft).toBe(restored);
    expect(selection.connectorsOff).toEqual(["mail"]);
  });

  it("requests a review when the same visible text restores a different role selection", async () => {
    const agent = { id: "qa", source: "agent", iconKey: "agent", label: "QA" } as const;
    const text = "@QA review this";
    const mentions = [{ spanId: "qa", start: 0, end: 3, mention: agent }];
    const restored = { ...draft, revision: 14, text, mentions };
    const options = { ...submission, readDraft: async () => restored };
    const message = { text, attachmentRefIds: [], agentMentions: [agent] };
    await expect(readTaskConnectorSelection({ ...options, message })).resolves.toMatchObject({
      draft: restored,
    });
    for (const agentMentions of [[], [{ ...agent, id: "another" }]]) {
      await expect(
        readTaskConnectorSelection({ ...options, message: { ...message, agentMentions } }),
      ).rejects.toThrow("Review it and send again");
    }
    await expect(
      readTaskConnectorSelection({
        ...options,
        message,
        readDraft: async () => ({ ...restored, mentions: [] }),
      }),
    ).rejects.toThrow("Review it and send again");
  });

  it.each([
    { ...draft, text: "Newer text" },
    {
      ...draft,
      text: "Send",
      attachments: [{ refId: "restored-file", name: "notes.txt", size: 2, sha256: "ab" }],
    },
  ])("retains a restored draft whose text or attachments changed", async (restored) => {
    await expect(
      readTaskConnectorSelection({
        ...submission,
        readDraft: async () => restored,
        message: { text: "Send", attachmentRefIds: [] },
      }),
    ).rejects.toThrow("Review it and send again");
  });
});
