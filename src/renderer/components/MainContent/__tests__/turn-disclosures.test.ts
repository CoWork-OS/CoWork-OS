import { describe, expect, it } from "vitest";
import type { EventType, TaskEvent } from "../../../../shared/types";
import {
  INITIAL_TURN_ID,
  applyTurnDisclosures,
  collectTurnReplyIds,
  getMemoryReplyEventIds,
  isPlanStepLifecycleEvent,
  isQuietActivityBlock,
  joinActivityAroundFileRows,
  mergeAdjacentActivityBlockRows,
  shouldUseTurnDisclosures,
  type TaskFeedRow,
} from "../task-feed-logic";

function makeEvent(
  id: string,
  timestamp: number,
  type: EventType,
  payload: Record<string, unknown> = {},
): TaskEvent {
  return { id, taskId: "task-1", timestamp, type, payload } as TaskEvent;
}

function eventRow(
  id: string,
  timestamp: number,
  type: EventType,
  payload: Record<string, unknown> = {},
): TaskFeedRow {
  return {
    kind: "timeline",
    key: `event:${id}`,
    estimatedHeight: 40,
    timelineIndex: timestamp,
    item: {
      kind: "event",
      event: makeEvent(id, timestamp, type, payload),
      eventIndex: timestamp,
      timestamp,
    },
    revision: id,
    visiblePerfEventId: id,
  };
}

function blockRow(id: string, events: TaskEvent[]): TaskFeedRow {
  return {
    kind: "timeline",
    key: `action-block:${id}`,
    estimatedHeight: 34,
    timelineIndex: events[0]?.timestamp ?? 0,
    item: {
      kind: "action_block",
      blockId: id,
      events,
      eventIndices: events.map((event) => event.timestamp),
      timestamp: events[0]?.timestamp ?? 0,
    },
    revision: id,
    visiblePerfEventId: null,
  };
}

const keysOf = (rows: TaskFeedRow[]) => rows.map((row) => row.key);

describe("connector screens in a folded turn", () => {
  const screenRow = (id: string, superseded: boolean): TaskFeedRow => ({
    kind: "connector-screen",
    key: `connector-screen:${id}`,
    estimatedHeight: 350,
    screen: { screenId: id, serverName: "Tickets", title: "Board", eventIndex: 120, superseded },
    revision: superseded ? "superseded" : "newest",
    visiblePerfEventId: null,
  });
  const rows = [
    eventRow("user-1", 100, "user_message", { message: "Show the board" }),
    blockRow("block-1", [makeEvent("call-1", 120, "tool_call", { tool: "mcp_show_board" })]),
    screenRow("old", true),
    screenRow("new", false),
    eventRow("answer-1", 200, "assistant_message", { message: "Three are open." }),
    eventRow("user-2", 300, "user_message", { message: "Thanks" }),
    eventRow("answer-2", 400, "assistant_message", { message: "Sure." }),
  ];

  it("stay in view, but only the newest of each page", () => {
    const project = (expanded: boolean) =>
      keysOf(
        applyTurnDisclosures(rows, {
          isTaskWorking: false,
          taskStartedAt: 90,
          isTurnExpanded: () => expanded,
        }).rows,
      );
    const folded = project(false);
    expect(folded).toContain("connector-screen:new");
    expect(folded).not.toContain("connector-screen:old");
    expect(folded).not.toContain("action-block:block-1");
    expect(project(true)).toContain("connector-screen:old");
  });
});

it("keeps the card of a session started in a folded turn", () => {
  const card: TaskFeedRow = {
    kind: "child-session",
    key: "child-session:s-1",
    estimatedHeight: 84,
    sessionTaskId: "s-1",
    title: "Compare the plans",
    revision: "Compare the plans",
    visiblePerfEventId: null,
  };
  const rows = [
    eventRow("user-1", 100, "user_message", { message: "Open a new session and compare them" }),
    blockRow("block-1", [makeEvent("call-1", 120, "tool_call", { tool: "start_session" })]),
    card,
    eventRow("answer-1", 200, "assistant_message", { message: "Started it." }),
    eventRow("user-2", 300, "user_message", { message: "Thanks" }),
    eventRow("answer-2", 400, "assistant_message", { message: "Sure." }),
  ];
  const folded = keysOf(
    applyTurnDisclosures(rows, {
      isTaskWorking: false,
      taskStartedAt: 90,
      isTurnExpanded: () => false,
    }).rows,
  );
  expect(folded).toContain("child-session:s-1");
  expect(folded).not.toContain("action-block:block-1");
});

describe("applyTurnDisclosures", () => {
  const firstTurn = [
    eventRow("commentary-1", 110, "assistant_message", { message: "Listing handlers." }),
    blockRow("block-1", [makeEvent("call-1", 120, "tool_call", { tool: "run_command" })]),
    eventRow("answer-1", 200, "assistant_message", { message: "Found two issues." }),
  ];
  const secondTurn = [
    eventRow("user-2", 300, "user_message", { message: "Fix them" }),
    blockRow("block-2", [makeEvent("call-2", 320, "tool_call", { tool: "edit_file" })]),
    eventRow("answer-2", 400, "assistant_message", { message: "Fixed." }),
  ];

  it("reveals only the folded turn containing the selected search message", () => {
    const { rows, turns } = applyTurnDisclosures([...firstTurn, ...secondTurn], {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
      revealRowKey: "event:commentary-1",
    });
    expect(keysOf(rows)).toContain("event:commentary-1");
    expect(turns.map((turn) => turn.expanded)).toEqual([true, false]);
  });

  it("folds a check that ran after the answer, and keeps what the turn delivered and any failure", () => {
    const outputs = { kind: "turn-outputs", key: "outputs", files: [] } as unknown as TaskFeedRow;
    const after = blockRow("after", [
      makeEvent("check", 210, "tool_call", { tool: "run_command" }),
      makeEvent("broken", 211, "timeline_error", { message: "Could not save" }),
    ]);
    const project = (expanded: boolean) =>
      keysOf(
        applyTurnDisclosures([...firstTurn, after, outputs], {
          isTaskWorking: false,
          taskStartedAt: 100,
          isTurnExpanded: () => expanded,
        }).rows,
      );
    const folded = project(false);
    expect(folded).not.toContain("action-block:after");
    expect(folded.indexOf("event:answer-1")).toBeLessThan(folded.indexOf("outputs"));
    expect(folded.some((key) => key.includes("broken"))).toBe(true);
    expect(project(true)).toContain("action-block:after");
  });

  it("shows work after the answer when the turn has no header to fold it behind", () => {
    const { rows } = applyTurnDisclosures(
      [
        eventRow("answer", 200, "assistant_message", { message: "Done." }),
        blockRow("after", [makeEvent("check", 210, "tool_call", { tool: "run_command" })]),
      ],
      { isTaskWorking: false, taskStartedAt: 100, isTurnExpanded: () => false },
    );
    expect(keysOf(rows)).toEqual(["event:answer", "action-block:after"]);
  });

  it("takes a stop out of the time only as far as the turn counts it", () => {
    const stop = { stopEventId: "s", stoppedAt: 150, recordedAt: 150, resumedAt: 190 };
    const time = (runStops: Array<typeof stop>) => {
      const [turn] = applyTurnDisclosures(firstTurn, {
        isTaskWorking: false,
        taskStartedAt: 100,
        isTurnExpanded: () => false,
        runStops,
      }).turns;
      return (turn.endedAt ?? 0) - turn.startedAt;
    };
    expect(time([])).toBe(100);
    expect(time([stop])).toBe(60);
    // The turn ended with its answer, before this stop.
    expect(time([{ ...stop, stoppedAt: 250, recordedAt: 250, resumedAt: 900 }])).toBe(100);
  });

  // Live 2026-11-09: "Show a sales dashboard in the canvas" finished with only "The dashboard is
  // in the canvas." The canvas card was folded behind "Worked for ..." with the tool rows.
  it("keeps a folded turn's latest canvas in view", () => {
    const canvasRow = (key: string, timestamp: number): TaskFeedRow =>
      ({
        kind: "timeline",
        key,
        estimatedHeight: 320,
        timelineIndex: timestamp,
        item: {
          kind: "canvas",
          session: { id: key } as never,
          timestamp,
          forceSnapshot: false,
        },
        revision: key,
        visiblePerfEventId: null,
      }) as TaskFeedRow;
    const { rows } = applyTurnDisclosures(
      [
        blockRow("block-canvas", [
          makeEvent("call-canvas", 110, "tool_call", { tool: "canvas_push" }),
        ]),
        canvasRow("canvas:old", 115),
        canvasRow("canvas:new", 120),
        eventRow("answer-canvas", 130, "assistant_message", {
          message: "The dashboard is in the canvas.",
        }),
      ],
      { isTaskWorking: false, taskStartedAt: 100, isTurnExpanded: () => false },
    );
    expect(keysOf(rows)).toEqual([
      `turn-header:${INITIAL_TURN_ID}`,
      "canvas:new",
      "event:answer-canvas",
    ]);
  });

  // Live 2026-12-25: a film downloaded from a GPU machine, and the frames shown while it was
  // rendered, disappeared behind "Worked for ..." as soon as the agent answered.
  it("keeps a folded turn's pictures in view, in one row", () => {
    const pictures = (key: string, image: object = {}) =>
      ({
        kind: "image-stack",
        key,
        estimatedHeight: 300,
        images: [{ path: `${key}.png`, eventIndex: 1, ...image }],
        revision: key,
        visiblePerfEventId: null,
      }) as TaskFeedRow;
    const { rows } = applyTurnDisclosures(
      [
        pictures("frame-1"),
        blockRow("block-render", [makeEvent("call-render", 110, "tool_call")]),
        pictures("frame-2"),
        eventRow("answer-render", 130, "assistant_message", { message: "The film is ready." }),
      ],
      { isTaskWorking: false, taskStartedAt: 100, isTurnExpanded: () => false },
    );
    expect(keysOf(rows)).toEqual([
      `turn-header:${INITIAL_TURN_ID}`,
      `turn-pictures:${INITIAL_TURN_ID}`,
      "event:answer-render",
    ]);
    const shown = (feed: TaskFeedRow[]) =>
      applyTurnDisclosures(feed, {
        isTaskWorking: false,
        taskStartedAt: 100,
        isTurnExpanded: () => false,
      }).rows.flatMap((row) => (row.kind === "image-stack" ? row.images : []).map((i) => i.path));
    expect(
      shown([
        pictures("a"),
        pictures("b"),
        eventRow("x", 130, "assistant_message", { message: "Done." }),
      ]),
    ).toEqual(["a.png", "b.png"]);
    // The answer shows the last version of the still; the earlier one is a different picture.
    const still = { seen: true, sourcePath: "still.png" };
    const versions = [pictures("v1", still), pictures("v2", still)];
    expect(
      shown([
        ...versions,
        eventRow("x", 130, "assistant_message", { message: "Done.\n\n![Still](still.png)" }),
      ]),
    ).toEqual(["v1.png"]);
    expect(
      shown([
        ...versions,
        eventRow("x", 130, "assistant_message", { message: "Done." }),
        pictures("result", { path: "still.png" }),
      ]),
    ).toEqual(["v1.png", "still.png"]);
  });

  it("keeps a folded turn's new video in view, unless the answer plays it", () => {
    const videoRow = eventRow("video-row", 120, "assistant_message", {
      message: 'Preview ready.\n\n::video{path="video/dew-drop.mp4" title="dew-drop.mp4"}',
      internal: true,
      generatedBy: "media_preview",
    });
    const shown = (answer: string, expanded: boolean) =>
      keysOf(
        applyTurnDisclosures(
          [
            eventRow("step-video", 110, "tool_call", { tool: "run_command" }),
            videoRow,
            eventRow("answer-video", 130, "assistant_message", { message: answer }),
            eventRow("after-video", 131, "file_created", { path: "video/dew-drop.mp4" }),
          ],
          { isTaskWorking: false, taskStartedAt: 100, isTurnExpanded: () => expanded },
        ).rows,
      ).filter((key) => key.startsWith("event:"));
    // Right below the answer, wherever its message is stored.
    const below = ["event:answer-video", "event:video-row", "event:after-video"];
    expect(shown("The film is ready: video/dew-drop.mp4.", false)).toEqual(below);
    expect(shown("The film is ready: video/dew-drop.mp4.", true)).toEqual([
      "event:step-video",
      ...below,
    ]);
    const embedded = 'Here it is.\n\n::video{path="video/dew-drop.mp4"}';
    expect(shown(embedded, false)).not.toContain("event:video-row");
  });

  it("keeps the person's answers to questions in view when the turn folds", () => {
    const { rows } = applyTurnDisclosures(
      [
        blockRow("block-ask", [makeEvent("call-ask", 105, "tool_call", { tool: "read_file" })]),
        eventRow("answers", 110, "assistant_message", {
          message: "You chose:\n- Scope: Wide",
          source: "structured_input_selection",
        }),
        blockRow("block-work", [makeEvent("call-work", 120, "tool_call", { tool: "edit_file" })]),
        eventRow("done", 130, "assistant_message", { message: "Changed all four screens." }),
      ],
      {
        isTaskWorking: false,
        taskStartedAt: 100,
        isTurnExpanded: () => false,
        keptEventIds: new Set(["answers"]),
      },
    );
    expect(keysOf(rows)).toEqual([`turn-header:${INITIAL_TURN_ID}`, "event:answers", "event:done"]);
  });

  // Live 2026-11-09: a run stopped after an approval led with "You chose: Allow once" as its
  // answer and read "Worked for 0s" although the command ran for seconds.
  it("does not take the echo of a card answer as the turn's answer", () => {
    const { turns } = applyTurnDisclosures(
      [
        eventRow("prompt-card", 110, "assistant_message", {
          message: "I need your decision. Choose Deny or Allow once below.",
          source: "assistant_approval_request",
        }),
        eventRow("choice", 120, "assistant_message", {
          message: "You chose:\n- Permission: Allow once",
          source: "structured_input_selection",
        }),
        blockRow("block-run", [makeEvent("call-run", 130, "tool_call", { tool: "run_command" })]),
        eventRow("cancelled", 5_000, "task_cancelled", {}),
      ],
      { isTaskWorking: false, taskStartedAt: 100, isTurnExpanded: () => false },
    );
    expect(turns[0]).toMatchObject({ startedAt: 100, endedAt: 5_000 });

    // While the card is still open, its prompt is what the turn shows.
    const waiting = applyTurnDisclosures(
      [
        blockRow("block-ask", [makeEvent("call-ask", 105, "tool_call", { tool: "run_command" })]),
        eventRow("prompt-open", 110, "assistant_message", {
          message: "I need your decision. Choose Deny or Allow once below.",
          source: "assistant_approval_request",
        }),
      ],
      { isTaskWorking: false, taskStartedAt: 100, isTurnExpanded: () => false },
    );
    expect(waiting.turns[0]).toMatchObject({ endedAt: 110, collapsible: true });

    // A run stopped after its opening message is timed to the stop.
    const stopped = applyTurnDisclosures(
      [
        eventRow("user-3", 1_000, "user_message", { message: "Run the slow build" }),
        blockRow("block-read", [makeEvent("call-read", 1_005, "tool_call", { tool: "read_file" })]),
        eventRow("kickoff", 1_010, "assistant_message", { message: "Starting the build." }),
        blockRow("block-slow", [
          makeEvent("call-slow", 1_020, "tool_call", { tool: "run_command" }),
        ]),
        eventRow("stop", 6_000, "task_cancelled", {}),
      ],
      { isTaskWorking: false, taskStartedAt: 900, isTurnExpanded: () => false },
    );
    expect(stopped.turns.at(-1)).toMatchObject({ startedAt: 1_000, endedAt: 6_000 });
  });

  it("folds each finished turn's work behind its own header", () => {
    const { rows, turns } = applyTurnDisclosures([...firstTurn, ...secondTurn], {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    expect(keysOf(rows)).toEqual([
      `turn-header:${INITIAL_TURN_ID}`,
      "event:answer-1",
      "event:user-2",
      "turn-header:turn:user-2",
      "event:answer-2",
    ]);
    expect(turns).toEqual([
      {
        id: INITIAL_TURN_ID,
        status: "worked",
        startedAt: 100,
        endedAt: 200,
        expanded: false,
        collapsible: true,
      },
      {
        id: "turn:user-2",
        status: "worked",
        startedAt: 300,
        endedAt: 400,
        expanded: false,
        collapsible: true,
      },
    ]);
  });

  it("shows an expanded turn's work between its header and answer", () => {
    const { rows } = applyTurnDisclosures([...firstTurn, ...secondTurn], {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: (turnId) => turnId === "turn:user-2",
    });

    expect(keysOf(rows)).toEqual([
      `turn-header:${INITIAL_TURN_ID}`,
      "event:answer-1",
      "event:user-2",
      "turn-header:turn:user-2",
      "action-block:block-2",
      "event:answer-2",
    ]);
  });

  it("keeps the running turn open with a working header and no final answer", () => {
    const { rows, turns } = applyTurnDisclosures([...firstTurn, ...secondTurn], {
      isTaskWorking: true,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    // While the turn runs no message is its answer yet, so everything stays in view.
    expect(keysOf(rows).slice(2)).toEqual([
      "event:user-2",
      "turn-header:turn:user-2",
      "action-block:block-2",
      "event:answer-2",
    ]);
    expect(turns[1]).toMatchObject({
      status: "working",
      endedAt: null,
      expanded: true,
      collapsible: false,
    });
  });

  it("surfaces critical events from folded work", () => {
    const rows = [
      blockRow("block-1", [
        makeEvent("call-1", 120, "tool_call", { tool: "run_command" }),
        makeEvent("error-1", 130, "error", { message: "Command failed" }),
      ]),
      eventRow("answer-1", 200, "assistant_message", { message: "Partially done." }),
    ];

    const result = applyTurnDisclosures(rows, {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    expect(keysOf(result.rows)).toEqual([
      `turn-header:${INITIAL_TURN_ID}`,
      "delivery-event:error-1:130",
      "event:answer-1",
    ]);
  });

  it("does not fold a finished turn that has no final answer", () => {
    const rows = [
      blockRow("block-1", [makeEvent("call-1", 120, "tool_call", { tool: "run_command" })]),
    ];

    const result = applyTurnDisclosures(rows, {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    expect(keysOf(result.rows)).toEqual([`turn-header:${INITIAL_TURN_ID}`, "action-block:block-1"]);
    expect(result.turns[0]).toMatchObject({ collapsible: false, expanded: true, endedAt: 120 });
  });

  it("skips the header for a turn that is only an answer", () => {
    const rows = [eventRow("answer-1", 200, "assistant_message", { message: "Hi." })];

    const result = applyTurnDisclosures(rows, {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    expect(keysOf(result.rows)).toEqual(["event:answer-1"]);
    expect(result.turns).toEqual([]);
  });

  it("prefers a non-commentary message as the turn's answer", () => {
    const rows = [
      eventRow("commentary-1", 110, "assistant_message", {
        message: "Checking the handlers.",
        phase: "commentary",
      }),
      blockRow("block-1", [makeEvent("call-1", 120, "tool_call", { tool: "run_command" })]),
      eventRow("answer-1", 200, "assistant_message", { message: "Two handlers are unguarded." }),
      eventRow("commentary-2", 210, "assistant_message", {
        message: "Recording the findings.",
        phase: "commentary",
      }),
      blockRow("block-2", [makeEvent("call-2", 220, "tool_call", { tool: "write_file" })]),
    ];

    const result = applyTurnDisclosures(rows, {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    expect(keysOf(result.rows)).toEqual([
      `turn-header:${INITIAL_TURN_ID}`,
      "event:answer-1",
      "event:commentary-2",
    ]);
  });

  it("treats a completion event carrying the final summary as the turn's answer", () => {
    const rows = [
      eventRow("kickoff", 110, "assistant_message", { message: "I'll map the folder first." }),
      blockRow("block-1", [makeEvent("call-1", 120, "tool_call", { tool: "list_directory" })]),
      eventRow("commentary-1", 130, "assistant_message", {
        message: "Reading the four components next.",
        phase: "commentary",
      }),
      blockRow("block-2", [makeEvent("call-2", 140, "tool_call", { tool: "read_file" })]),
      eventRow("done", 400, "task_completed", {
        resultSummary: "Each component's responsibility is summarized below.",
      }),
    ];

    const result = applyTurnDisclosures(rows, {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    expect(keysOf(result.rows)).toEqual([`turn-header:${INITIAL_TURN_ID}`, "event:done"]);
    expect(result.turns[0]).toMatchObject({ endedAt: 400, collapsible: true });
  });

  it("does not treat internal assistant messages as the turn's answer", () => {
    const rows = [
      blockRow("block-1", [makeEvent("call-1", 120, "tool_call", { tool: "run_command" })]),
      eventRow("answer-1", 200, "assistant_message", { message: "Done." }),
      eventRow("internal-1", 210, "assistant_message", { message: "note", internal: true }),
    ];

    const result = applyTurnDisclosures(rows, {
      isTaskWorking: false,
      taskStartedAt: 100,
      isTurnExpanded: () => false,
    });

    expect(keysOf(result.rows)).toEqual([
      `turn-header:${INITIAL_TURN_ID}`,
      "event:answer-1",
      "event:internal-1",
    ]);
  });
});

describe("turn disclosure helpers", () => {
  it("enables turn headers only for the compact transcript", () => {
    const base = { verboseSteps: false, isReplayMode: false, isConversationOnlySurface: false };
    expect(shouldUseTurnDisclosures(base)).toBe(true);
    expect(shouldUseTurnDisclosures({ ...base, verboseSteps: true })).toBe(false);
    expect(shouldUseTurnDisclosures({ ...base, isReplayMode: true })).toBe(false);
    expect(shouldUseTurnDisclosures({ ...base, isConversationOnlySurface: true })).toBe(false);
  });

  it("recognizes plan-step start and finish markers but not failures", () => {
    expect(isPlanStepLifecycleEvent(makeEvent("s", 1, "step_started"))).toBe(true);
    expect(isPlanStepLifecycleEvent(makeEvent("c", 1, "step_completed"))).toBe(true);
    expect(isPlanStepLifecycleEvent(makeEvent("f", 1, "step_failed"))).toBe(false);
  });
});

describe("mergeAdjacentActivityBlockRows", () => {
  it("merges long runs without modifying source blocks or crossing a message", () => {
    const rows = Array.from({ length: 100 }, (_, i) =>
      blockRow(String(i), [makeEvent(String(i), i, "tool_call")]),
    );
    const message = eventRow("answer", 100, "assistant_message", { message: "Done." });
    const snapshot = structuredClone(rows);
    const merged = mergeAdjacentActivityBlockRows([...rows, message, rows[0]]);
    expect(rows).toEqual(snapshot);
    expect(merged).toHaveLength(3);
    expect(merged[0]).toMatchObject({
      key: "action-block:0",
      revision: rows.map((row) => row.revision).join("+"),
      timelineIndex: 99,
      item: { eventIndices: rows.map((_, i) => i) },
    });
    expect(merged[1]).toBe(message);
    expect(merged[2]).toBe(rows[0]);
  });

  it("joins neighbouring activity blocks and keeps the first block's identity", () => {
    const rows = [
      blockRow("block-1", [makeEvent("call-1", 10, "tool_call", { tool: "write_file" })]),
      blockRow("block-2", [makeEvent("call-2", 20, "tool_call", { tool: "run_command" })]),
      eventRow("answer", 30, "assistant_message", { message: "Done." }),
      blockRow("block-3", [makeEvent("call-3", 40, "tool_call", { tool: "grep" })]),
    ];

    const merged = mergeAdjacentActivityBlockRows(rows);

    expect(keysOf(merged)).toEqual([
      "action-block:block-1",
      "event:answer",
      "action-block:block-3",
    ]);
    const first = merged[0] as Extract<TaskFeedRow, { kind: "timeline" }>;
    expect(first.item.kind).toBe("action_block");
    if (first.item.kind !== "action_block") throw new Error("Expected the merged activity block");
    expect(first.item.blockId).toBe("block-1");
    expect(first.item.events.map((entry: TaskEvent) => entry.id)).toEqual(["call-1", "call-2"]);
    expect(first.item.eventIndices).toEqual([10, 20]);
    expect(first.timelineIndex).toBe(20);
  });
});

describe("isQuietActivityBlock", () => {
  it("flags blocks made only of lifecycle markers with no tool activity", () => {
    const markers = [
      makeEvent("created", 1, "task_created"),
      makeEvent("started", 2, "step_started"),
      makeEvent("done", 3, "step_completed"),
    ];
    expect(isQuietActivityBlock(markers, 0)).toBe(true);
    expect(isQuietActivityBlock(markers, 2)).toBe(false);
    expect(isQuietActivityBlock([...markers, makeEvent("fail", 4, "step_failed")], 0)).toBe(false);
  });
});

describe("joinActivityAroundFileRows", () => {
  const call = (id: string, at: number) => makeEvent(id, at, "tool_call", { tool: "read_file" });
  const rows = [
    eventRow("user", 100, "user_message", { message: "Write it" }),
    blockRow("one", [call("a", 110)]),
    eventRow("file", 120, "file_created", { path: "proposal.md" }),
    blockRow("two", [call("b", 130)]),
    eventRow("said", 140, "assistant_message", { message: "Written." }),
    blockRow("three", [call("c", 150)]),
  ];

  it("joins the blocks a file row split, and no others", () => {
    const joined = joinActivityAroundFileRows(rows, { isTaskWorking: false });
    expect(keysOf(joined)).toEqual([
      "event:user",
      "action-block:one",
      "event:file",
      "event:said",
      "action-block:three",
    ]);
    const block = joined[1];
    const events =
      block.kind === "timeline" && block.item.kind === "action_block" ? block.item.events : [];
    expect(events.map((event) => (event as TaskEvent).id)).toEqual(["a", "b"]);
  });

  it("leaves the turn that is still running in its order", () => {
    expect(keysOf(joinActivityAroundFileRows(rows, { isTaskWorking: true }))).toEqual(keysOf(rows));
    const later = [...rows, eventRow("next", 200, "user_message", { message: "And now" })];
    expect(joinActivityAroundFileRows(later, { isTaskWorking: true })).toHaveLength(
      later.length - 1,
    );
  });
});

describe("collectTurnReplyIds", () => {
  it("gives every reply the replies of its own turn", () => {
    const turns = collectTurnReplyIds([
      makeEvent("r1", 1, "assistant_message"),
      makeEvent("r2", 2, "assistant_message"),
      makeEvent("u", 3, "user_message"),
      makeEvent("r3", 4, "assistant_message"),
    ]);
    expect(turns.get("r1")).toEqual(["r1", "r2"]);
    expect(turns.get("r3")).toEqual(["r3"]);
    expect(turns.has("u")).toBe(false);
  });
});

describe("getMemoryReplyEventIds", () => {
  const item = (event: TaskEvent) => ({ kind: "event", event });
  const items = [
    item(makeEvent("r1", 1, "assistant_message", { message: "Checking." })),
    item(makeEvent("r2", 2, "assistant_message", { message: "Done." })),
    { kind: "action_block" },
    item(
      makeEvent("video", 3, "assistant_message", { message: "v", generatedBy: "media_preview" }),
    ),
    item(makeEvent("stop", 4, "task_interrupted")),
    item(makeEvent("u", 5, "user_message", { message: "Next" })),
    item(makeEvent("r3", 6, "assistant_message", { message: "Working" })),
  ];

  it("picks the last reply of each turn, whatever work, stop or video follows it", () => {
    expect([...getMemoryReplyEventIds(items, false)]).toEqual(["r2", "r3"]);
  });

  it("waits for the running turn to end", () => {
    expect([...getMemoryReplyEventIds(items, true)]).toEqual(["r2"]);
  });
});
