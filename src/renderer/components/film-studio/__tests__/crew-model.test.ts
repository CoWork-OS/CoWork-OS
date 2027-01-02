import { describe, expect, it } from "vitest";
import {
  STUDIO_FIRST_TASK,
  type StudioJob,
  type StudioMessage,
  type StudioSeat,
  type StudioTurn,
} from "../../../../shared/studio";
import {
  channelRows,
  describeNotices,
  claimName,
  CREW_ROLES,
  describeSend,
  describeDelivery,
  describeWork,
  formatDay,
  handleNames,
  handOverState,
  addressedHandles,
  isAddress,
  lastReceivers,
  describeLeftOut,
  mentionAt,
  receiversAfterEdit,
  receiversWithName,
  messagePieces,
  messagePreview,
  quoteMessage,
  openQuestions,
  seatsToHandOver,
  shortModelName,
  splitPrompt,
  suggestHandle,
  toggleRole,
  withNewest,
  withOlder,
  type ChannelHistory,
} from "../crew-model";
import { jobEndNotice } from "../../../../electron/studio/crew/message-text";
import { turnParts, turnSummary } from "../turn-model";
import { filmSnapshot, serverTurns, STUDIO_NOW } from "./fixtures";

const { seats, messages } = filmSnapshot();
const [opus, light, codex, checker] = seats;
const as = (seat: StudioSeat, change: Partial<StudioSeat>): StudioSeat => ({ ...seat, ...change });
const message = (seq: number, change: Partial<StudioMessage>): StudioMessage => ({
  ...messages[0],
  id: `m${seq}`,
  seq,
  createdAt: STUDIO_NOW + seq * 1_000,
  toEveryone: false,
  deliveries: [],
  ...change,
});

describe("names", () => {
  it("makes a free handle from what people call the model", () => {
    expect(shortModelName("Claude Opus 5.6")).toBe("opus");
    expect(shortModelName("GPT-6.3 Astra")).toBe("astra");
    expect(shortModelName("glm-5.3")).toBe("glm");
    expect(shortModelName("Codex ACP")).toBe("codex");
    expect(suggestHandle("opus", [])).toBe("opus");
    expect(suggestHandle("opus", ["opus", "opus-2"])).toBe("opus-3");
    expect(suggestHandle("crew", [])).toBe("crew-2");
    expect(suggestHandle("  42 ", [])).toBe("agent");
    expect(suggestHandle("x".repeat(60), ["x".repeat(21)])).toBe(`${"x".repeat(21)}-2`);
  });

  it("keeps a list of names short", () => {
    expect(handleNames([opus])).toBe("@opus");
    expect(handleNames(seats.slice(0, 3))).toBe("@opus, @light and @codex");
    expect(handleNames(seats)).toBe("@opus, @light and 2 others");
  });

  it("puts a job into the text and takes only that out again", () => {
    const [scenes, look] = CREW_ROLES;
    const both = toggleRole(toggleRole("My own words.", scenes), look);
    expect(both.split("\n")).toEqual(["My own words.", scenes.text, look.text]);
    expect(toggleRole(both, scenes)).toBe(`My own words.\n${look.text}`);
  });

  it("names what is reserved", () => {
    expect(claimName("shot:s3")).toBe("s3");
    expect(claimName("path:src/a.py")).toBe("src/a.py");
    expect(claimName("path:")).toBe("The whole film folder");
    expect(claimName("path:", "film")).toBe("The whole film folder");
    expect(claimName("path:", "writing")).toBe("The whole project folder");
    expect(claimName("path:", "research")).toBe("The whole project folder");
    expect(claimName("path:", "general")).toBe("The whole project folder");
    expect(claimName("mac-gpu")).toBe("This computer's graphics card");
  });
});

describe("a quote", () => {
  it("marks every line of the agent's words and leaves the person's own after them", () => {
    expect(quoteMessage("One.\n\nTwo.", "Why two?")).toBe("> One.\n>\n> Two.\n\nWhy two?");
  });
});

describe("who starts", () => {
  it("offers a manual handover for a held idle agent without starting a normal queue twice", () => {
    const idle = as(light, { state: "idle", waiting: 1, wakesItself: true });
    expect(handOverState(idle)).toBe("none");
    for (const wakeHold of ["paused", "rate", "hops", "broadcast", "retry"] as const) {
      expect(handOverState({ ...idle, wakeHold })).toBe("ready");
      expect(handOverState({ ...idle, wakeHold, state: "working" })).toBe("none");
      expect(handOverState({ ...idle, wakeHold, waiting: 0 })).toBe("none");
    }
  });

  it("offers to hand over only where a click does something", () => {
    expect(seatsToHandOver(seats).map((seat) => seat.handle)).toEqual(["opus", "checker"]);
    expect(handOverState(as(codex, { waiting: 1 }))).toBe("busy");
    expect(handOverState(as(codex, { waiting: 1, state: "idle" }))).toBe("ready");
    expect(handOverState(as(light, { waiting: 1 }))).toBe("none");
    expect(handOverState(as(light, { waiting: 1, state: "failed" }))).toBe("ready");
  });

  it("waits for the person to resume an agent that the app's end cut off", () => {
    const cut = as(checker, { state: "stopped", interrupted: true, waiting: 1 });
    expect(handOverState(cut)).toBe("none");
    expect(describeSend([cut])).toBe(
      "@checker was interrupted. The message waits until you resume it in Crew.",
    );
    expect(describeSend([cut, opus])).toBe(
      "Starts nobody now. @opus gets it next. Waits for @checker, interrupted.",
    );
  });

  it("says before sending what the message does", () => {
    expect(describeSend([])).toBe("Choose who gets this message.");
    expect(describeSend([checker, as(light, { state: "idle" })])).toBe(
      "Starts @checker and @light.",
    );
    expect(describeSend([opus])).toBe("@opus is working and gets it next.");
    expect(describeSend([light])).toBe("@light waits for your answer first.");
    expect(describeSend([codex])).toContain("waits until it is read or you hand it over");
    expect(describeSend([as(codex, { state: "offline" })])).toBe(
      "@codex can't be reached, so the message waits.",
    );
    expect(describeSend([checker, opus])).toBe("Starts @checker. @opus gets it next.");
  });

  it("names everybody in few words when a message goes to all", () => {
    expect(describeSend(seats)).toBe(
      "Starts @checker. @opus gets it next. @light after your answer. Waits for @codex, in a turn.",
    );
    expect(describeSend([opus, codex])).toBe(
      "Starts nobody now. @opus gets it next. Waits for @codex, in a turn.",
    );
  });

  it("says under a message who has not got it", () => {
    const waiting = (seat: StudioSeat, change: Partial<StudioMessage> = {}) =>
      message(9, {
        fromSeatId: "seat-codex",
        deliveries: [{ seatId: seat.id, state: "waiting", at: 0 }],
        ...change,
      });
    expect(describeDelivery(waiting(opus), seats, false)).toBe("Not handed over to @opus yet.");
    expect(describeDelivery(waiting(light), seats, false)).toBe("Not read by @light yet.");
    expect(describeDelivery(waiting(light), seats, true)).toContain("until you end the pause");
    expect(describeDelivery(waiting(light, { toEveryone: true }), seats, false)).toBe(
      "@light reads it next turn.",
    );
    // Between agents it also says that a message arrived.
    expect(describeDelivery(messages[2], seats, false)).toBe("Read by @light.");
    expect(describeDelivery({ ...messages[2], fromSeatId: null }, seats, false)).toBeNull();
    expect(describeDelivery({ ...messages[2], toEveryone: true }, seats, false)).toBeNull();
    const at = STUDIO_NOW;
    const deliveries = [
      { seatId: light.id, state: "read" as const, at },
      { seatId: codex.id, state: "delivered" as const, at },
      { seatId: opus.id, state: "waiting" as const, at },
      { seatId: "left", state: "read" as const, at },
    ];
    expect(describeDelivery({ ...messages[2], deliveries }, seats, false)).toBe(
      "Read by @light. Handed to @codex with its turn. Not handed over to @opus yet.",
    );
    // An agent that left can't get anything any more.
    expect(describeDelivery(waiting(opus), [], false)).toBeNull();
  });
});

describe("the channel", () => {
  it("finds questions that nobody answered", () => {
    expect([...openQuestions(messages)]).toEqual(["message-5"]);
    const question = message(1, { fromSeatId: light.id, forDirector: true });
    const other = message(2, { fromSeatId: opus.id, forDirector: true });
    const notice = message(3, { kind: "system", forDirector: true });
    const answer = message(4, { toSeatIds: [light.id] });
    expect([...openQuestions([question, other, notice, answer])]).toEqual(["m2"]);
    expect(openQuestions([question, other, message(4, { toEveryone: true })]).size).toBe(0);
    expect(openQuestions([message(1, { toEveryone: true }), { ...question, seq: 2 }]).size).toBe(1);
    const asked = [question, other, notice];
    expect([...openQuestions(asked, { upTo: 1, ids: ["m3"] })]).toEqual(["m2"]);
    expect(openQuestions(asked, { upTo: 3, ids: [] }).size).toBe(0);
  });

  it("keeps a review's recipients without treating the review as an answer", () => {
    const question = message(1, { fromSeatId: light.id, forDirector: true });
    const review = message(2, { kind: "review", toSeatIds: [light.id] });
    expect(lastReceivers([question, review], seats)).toEqual({
      everyone: false,
      seatIds: [light.id],
    });
    expect([...openQuestions([question, review])]).toEqual(["m1"]);
  });

  it("writes to whom the person wrote last", () => {
    expect(lastReceivers(messages, seats)).toEqual({ everyone: true, seatIds: [] });
    const mine = message(8, { toSeatIds: [opus.id, "seat-gone"] });
    expect(lastReceivers([...messages, mine], seats)).toEqual({
      everyone: false,
      seatIds: [opus.id],
    });
    // Never everyone by itself once it is not known: that would start every agent.
    expect(lastReceivers([mine], [light])).toBeNull();
    const others = Array.from({ length: 200 }, (_, index) =>
      message(index + 1, { fromSeatId: opus.id }),
    );
    expect(lastReceivers(others, seats)).toBeNull();
    expect(lastReceivers(others.slice(1), seats)).toEqual({ everyone: true, seatIds: [] });
  });

  it("keeps messages that leave the snapshot, but never hides a hole between them", () => {
    const from = (first: number, last: number) =>
      Array.from({ length: last - first + 1 }, (_, index) => message(first + index, {}));
    const seqs = (history: ChannelHistory) =>
      [...history.earlier, ...history.newest].map((entry) => entry.seq);
    const start = { newest: from(11, 20), earlier: from(5, 10), atStart: true };
    const later = withNewest(start, from(14, 23));
    expect(seqs(later)).toEqual(from(5, 23).map((entry) => entry.seq));
    expect(later.atStart).toBe(true);
    expect(seqs(withNewest(start, from(21, 30)))).toEqual(from(5, 30).map((entry) => entry.seq));

    const overnight = withNewest(start, from(40, 49));
    expect(overnight).toMatchObject({ earlier: [], atStart: false });
    // An answer to a question from before the hole does not fit any more.
    expect(withOlder(overnight, from(1, 4), 5)).toBe(overnight);
    expect(seqs(withOlder(overnight, from(35, 39).reverse(), 40))).toEqual(
      from(35, 49).map((entry) => entry.seq),
    );
    expect(withOlder(overnight, [], 40).atStart).toBe(true);
  });

  it("puts a day line where a new day begins and joins what belongs together", () => {
    const day = 24 * 3_600_000;
    const rows = channelRows([
      message(1, { createdAt: STUDIO_NOW - day }),
      message(2, { createdAt: STUDIO_NOW }),
      message(3, { createdAt: STUDIO_NOW + 60_000 }),
      message(4, { createdAt: STUDIO_NOW + 120_000, toSeatIds: [opus.id] }),
    ]);
    expect(rows.map((row) => (row.kind === "message" ? row.follows : row.kind))).toEqual([
      "day",
      false,
      "day",
      false,
      true,
      false,
    ]);
    expect(formatDay(STUDIO_NOW, STUDIO_NOW)).toBe("Today");
    expect(formatDay(STUDIO_NOW - day, STUDIO_NOW)).toBe("Yesterday");
    expect(formatDay(STUDIO_NOW - 3 * day, STUDIO_NOW)).toBe("Saturday 26 December");
    expect(formatDay(STUDIO_NOW - 400 * day, STUDIO_NOW)).toMatch(/2025$/);
  });

  it("folds notices in a row, and keeps a failed job and the messages between them apart", () => {
    const notice = (seq: number, rest: Partial<StudioMessage> = {}) =>
      message(seq, { kind: "system", ...rest });
    const rows = channelRows([
      message(1, {}),
      notice(2),
      notice(3),
      notice(4, { forDirector: true }),
      notice(5),
      message(6, {}),
      notice(7),
      notice(8),
      notice(9),
    ]).filter((row) => row.kind !== "day");
    expect(
      rows.map((row) =>
        row.kind === "notices" ? row.messages.map(({ seq }) => seq) : row.message.seq,
      ),
    ).toEqual([1, [2, 3], 4, 5, 6, [7, 8, 9]]);
  });

  it("counts the finished jobs among folded notices, in the words the app writes", () => {
    const over = (state: StudioJob["state"]) => ({
      body: jobEndNotice({
        id: state,
        name: 's3 "last" look',
        machineName: "Lambda 1",
        state,
        frames: { remoteDir: "s3", start: 1, end: 4 },
        framesDone: 4,
      } as StudioJob).body,
    });
    const finished = over("finished");
    expect(describeNotices([finished, finished])).toBe("2 jobs finished");
    expect(describeNotices([finished, over("stopped")])).toBe("1 job finished, 1 other notice");
    expect(describeNotices([over("stopped"), { body: "The crew goes on." }])).toBe("2 notices");
  });

  it("finds code, addresses and names, and leaves the rest as text", () => {
    const text =
      "@opus see `a.py` (https://example.com/a?b=1). Not me@opus or @nobody\n```py\nx=1\n```";
    const pieces = messagePieces(text, new Set(["opus"]));
    expect(pieces.filter((piece) => piece.kind !== "text")).toEqual([
      { kind: "mention", text: "@opus" },
      { kind: "code", text: "a.py" },
      { kind: "link", text: "https://example.com/a?b=1" },
      { kind: "block", text: "x=1" },
    ]);
    expect(messagePieces("javascript:alert(1) <b>x</b>", new Set())).toEqual([
      { kind: "text", text: "javascript:alert(1) <b>x</b>" },
    ]);
  });

  it("condenses markdown for quoted, collapsed and reply previews", () => {
    const text = "**Öneri:**\n- Bir\n- İki\n\n`**literal**`";
    expect(messagePreview(text, 80)).toBe("Öneri: • Bir • İki **literal**");
    expect(messagePreview(text, 6)).toBe("Öneri:…");
  });

  it("knows which name is being typed, and whether it addresses the message", () => {
    expect(mentionAt("@", 1)).toEqual({ query: "", from: 0 });
    expect(mentionAt("Hi @Li there", 6)).toEqual({ query: "li", from: 3 });
    expect(mentionAt("me@li", 5)).toBeNull();
    expect(mentionAt("@light ", 7)).toBeNull();
    expect(isAddress("")).toBe(true);
    expect(isAddress("@opus, @light ")).toBe(true);
    expect(isAddress("Ask ")).toBe(false);
    expect(addressedHandles("@opus, @light and @opus look at s4 with @sound")).toEqual([
      "opus",
      "light",
    ]);
    expect(addressedHandles("Ask @light")).toEqual([]);
  });
});

describe("turns on a server", () => {
  const [turn] = serverTurns();

  describe("who gets a message", () => {
    const crew = seats;
    const to = (...agents: { id: string }[]) => ({
      everyone: false,
      seatIds: agents.map((agent) => agent.id),
    });
    const everyone = { everyone: true, seatIds: [] };
    /** Types a text letter by letter. */
    const type = (text: string, now = to(opus), chosen = false) => {
      let receivers = now;
      for (let end = 1; end <= text.length; end += 1) {
        const choice = { now: receivers, chosen, seats: crew };
        receivers = receiversAfterEdit(choice, text.slice(0, end - 1), text.slice(0, end), end);
      }
      return receivers;
    };
    const paste = (text: string, now = to(opus), chosen = false, before = "") =>
      receiversAfterEdit({ now, chosen, seats: crew }, before, text, text.length);

    it.each([
      ["typed", type],
      ["pasted", paste],
    ])("keeps the agents chosen with the buttons: %s", (_, write) => {
      expect(write("@light is drawing frame 200.", to(checker), true)).toEqual(to(checker, light));
      expect(write("@light is drawing frame 200.", everyone, true)).toEqual(everyone);
    });

    it.each([
      ["typed", type],
      ["pasted", paste],
    ])("adds an agent named later in the text: %s", (_, write) => {
      expect(write("Go on. @checker: judge them only.")).toEqual(to(opus, checker));
      expect(write("Read `@checker` in the log.")).toEqual(to(opus));
    });

    it.each([
      ["typed", type],
      ["pasted", paste],
    ])("lets a name at the start replace whom the last message went to: %s", (_, write) => {
      expect(write("@light look at s4")).toEqual(to(light));
      expect(write("@light, @checker look at s4", everyone)).toEqual(to(light, checker));
    });

    it("does not add an agent again that was taken out, and picks follow the same rule", () => {
      expect(paste("@light and so on", to(checker), true, "@light and")).toEqual(to(checker));
      expect(paste("Ask @light", to(checker), true, "A longer text without names")).toEqual(
        to(checker, light),
      );
      const choice = { now: to(checker), seats: crew };
      expect(receiversWithName({ ...choice, chosen: true }, light, "")).toEqual(to(checker, light));
      expect(receiversWithName({ ...choice, chosen: false }, light, "")).toEqual(to(light));
    });

    it("says who is named without getting it", () => {
      expect(describeLeftOut("@light draws, @checker waits", crew, [checker])).toBe(
        "@light is named, but does not get this message.",
      );
      expect(describeLeftOut("@light draws, @checker waits", crew, [opus])).toBe(
        "@light and @checker are named, but do not get this message.",
      );
      expect(describeLeftOut("@light draws", crew, crew)).toBe("");
    });
  });

  it("puts tools that follow one another together, with their results", () => {
    const parts = turnParts([
      ...turn.events,
      { type: "tool", id: "a", name: "Read", summary: "a.py" },
      { type: "tool", id: "b", name: "Edit", summary: "b.py" },
      { type: "tool_done", id: "b", ok: false, summary: "No such file" },
      { type: "tool_done", id: "unknown", ok: true },
      { type: "text", text: "  " },
    ]);
    expect(parts.map((part) => part.kind)).toEqual(["text", "tools", "notice", "tools"]);
    expect(parts[3]).toEqual({
      kind: "tools",
      tools: [
        { id: "a", name: "Read", summary: "a.py", state: "open" },
        { id: "b", name: "Edit", summary: "b.py", state: "failed", result: "No such file" },
      ],
    });
  });

  it("sums up only what the program reported", () => {
    const ended = (change: Partial<StudioTurn>): StudioTurn => ({
      ...turn,
      state: "done",
      endedAt: turn.startedAt + 90_000,
      ...change,
    });
    expect(turnSummary(turn)).toBe("");
    expect(turnSummary(ended({}))).toBe("Done · 2 min");
    expect(
      turnSummary(ended({ usage: { inputTokens: 12_000, outputTokens: 345, costUsd: 0.42 } })),
    ).toBe("Done · 2 min · 12,345 tokens · $0.42 reported");
  });
});

it("parts an agent's first task from the briefing before it", () => {
  const first = `You are @light in the crew.\nRules${STUDIO_FIRST_TASK}Fix s3`;
  expect(splitPrompt(first)).toEqual({
    briefing: "You are @light in the crew.\nRules",
    task: "Fix s3",
  });
  expect(splitPrompt("Darker, please")).toEqual({ briefing: null, task: "Darker, please" });
});

it("says in one line what an agent did beside writing", () => {
  const none = { commands: 0, reads: 0, pages: 0, files: [], pictures: [] };
  const picture = (name: string, seen: boolean) => ({ id: name, name, seen });
  expect(describeWork(none)).toBeNull();
  expect(describeWork({ ...none, commands: 1 })).toBe("Ran 1 command");
  expect(
    describeWork({
      commands: 4,
      reads: 2,
      pages: 1,
      files: ["a.cpp", "b.py", "c.py", "d.py"],
      pictures: [picture("x", true), picture("y", true), picture("z", false)],
    }),
  ).toBe(
    "Ran 4 commands, read 2 files, took 1 step on the web, looked at 2 pictures, made 1 picture, wrote a.cpp, b.py and 2 more files",
  );
});
