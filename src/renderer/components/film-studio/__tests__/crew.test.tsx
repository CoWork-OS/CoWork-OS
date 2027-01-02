/** The crew, the channel and their dialogs as markup. Rules in words are in crew-model.test.ts. */
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioFilmSnapshot, StudioSeat, StudioTurn } from "../../../../shared/studio";
import type { StudioActions, StudioRead } from "../../../state/film-studio-store";
import type { SelectionReplyPopover } from "../../MainContent/SelectionReplyPopover";
import { AddAgentDialog, describeWaking } from "../AddAgentDialog";
import { NEW_RUNTIME } from "../agent-runtime";
import { AgentCard } from "../AgentCard";
import { resumeSeat } from "../resume-seat";
import { STUDIO_MEDIA } from "../../../../shared/studio-media";
import { geminiMediaRequest, mediaRequest } from "../MediaAbilities";
import { ChannelComposer } from "../ChannelComposer";
import { ChannelPanel } from "../ChannelPanel";
import { messageBoxes, NO_DRAFT } from "../message-drafts";
import { ConversationSheet } from "../ConversationSheet";
import { CrewTab } from "../CrewTab";
import { StudioMarkdown } from "../StudioMarkdown";
import { OutputText } from "../ProjectWork";
import { RuntimePicker } from "../RuntimePicker";
import { AllFiles, ServerFilesDialog } from "../ServerFilesDialog";
import { SignInDialog } from "../SignInDialog";
import type { FilmPageContext } from "../studio-page";
import type { AgentSourcesRead } from "../use-agent-sources";
import {
  emptyFilmSnapshot,
  filmSnapshot,
  machinesSnapshot,
  serverTurns,
  STUDIO_NOW,
} from "./fixtures";
import { preview } from "./preview";

const reads = vi.hoisted(() => ({
  turns: null as unknown,
  sources: null as unknown,
  updates: null as unknown,
}));
vi.mock("react-dom", async (load) => ({
  ...(await load<typeof import("react-dom")>()),
  createPortal: (children: ReactNode) => children,
}));
vi.mock("../../../state/film-studio-store", async (load) => ({
  ...(await load<typeof import("../../../state/film-studio-store")>()),
  useStudioTurns: () => reads.turns,
  useStudioUpdates: () => reads.updates,
}));
vi.mock("../use-agent-sources", async (load) => ({
  ...(await load<typeof import("../use-agent-sources")>()),
  useAgentSources: () => reads.sources,
}));

/** What Latest work gives to the popover over selected words; selecting needs a real window. */
const quoting = vi.hoisted(() => ({
  props: null as unknown as ComponentProps<typeof SelectionReplyPopover>,
}));
vi.mock("../../MainContent/SelectionReplyPopover", () => ({
  SelectionReplyPopover: (props: typeof quoting.props) => {
    quoting.props = props;
    return null;
  },
}));

const noop = () => undefined;
const actions = (change: Partial<StudioActions> = {}): StudioActions => ({
  request: async () => ({ ok: false, error: "" }),
  isPending: () => false,
  errorOf: () => null,
  clearError: noop,
  ...change,
});
const live = <T,>(data: T | null, rest: Partial<StudioRead<T>> = {}): StudioRead<T> => ({
  data,
  error: null,
  loading: false,
  refresh: async () => undefined,
  ...rest,
});
const pageOf = (
  snapshot: StudioFilmSnapshot = filmSnapshot(),
  change: Partial<FilmPageContext> = {},
): FilmPageContext => ({
  snapshot,
  actions: actions(),
  machines: live(machinesSnapshot()),
  openSession: noop,
  openSettings: noop,
  notify: noop,
  openTab: noop,
  openSeat: noop,
  writeTo: noop,
  ...change,
});
const sources = (change: Partial<AgentSourcesRead> = {}): AgentSourcesRead => ({
  claude: null,
  agents: null,
  providers: null,
  error: null,
  loading: false,
  retry: noop,
  ...change,
});
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
/** The part of the markup that belongs to one agent's card. */
const cardOf = (html: string, handle: string) =>
  html.split('<li class="fs-agent-card"').find((part) => part.includes(`>@${handle}</h3>`)) ?? "";

beforeEach(() => {
  vi.useFakeTimers({ now: STUDIO_NOW, toFake: ["Date"] });
  vi.stubGlobal("document", { body: null, visibilityState: "visible" });
  reads.turns = live(serverTurns());
  reads.sources = sources();
  reads.updates = live([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("crew", () => {
  const crew = (page = pageOf()) => renderToStaticMarkup(<CrewTab {...page} />);

  it("offers to let messages start agents on the person's plans, and says what that does", () => {
    const shown = (
      film: Partial<StudioFilmSnapshot["film"]>,
      seats?: StudioFilmSnapshot["seats"],
    ) => {
      const snapshot = filmSnapshot();
      const html = crew(
        pageOf({
          ...snapshot,
          film: { ...snapshot.film, ...film },
          seats: seats ?? snapshot.seats,
        }),
      );
      return html.match(/<div class="fs-plan-starts">.*?<\/div>/s)?.[0] ?? "";
    };
    expect(shown({})).toContain('aria-checked="false"');
    expect(words(shown({}))).toMatch(/Messages to @.* wait until you hand them over\./);
    expect(shown({ planStarts: true })).toContain('aria-checked="true"');
    expect(words(shown({ planStarts: true }))).toMatch(
      /Messages start @.* without your click and use your plan, up to 12 times an hour/,
    );
    // A crew on API keys has nothing to switch, unless it is on.
    const keys = filmSnapshot().seats.filter(
      ({ runtime }) => runtime.kind === "provider" && runtime.providerType !== "xai",
    );
    expect(keys.length).toBeGreaterThan(0);
    expect(shown({}, keys)).toBe("");
    expect(words(shown({ planStarts: true }, keys))).toContain(
      "Messages start agents on your plans",
    );
  });

  it("distinguishes an assignment from its temporary reservation on the same card", () => {
    const snapshot = filmSnapshot();
    const seat = snapshot.seats[0];
    const claims = ["item:ch1", "path:"].map((target, index) => ({
      ...snapshot.claims[0],
      id: String(index),
      seatId: seat.id,
      target,
    }));
    const html = renderToStaticMarkup(
      <AgentCard
        kind="writing"
        seat={seat}
        handles={[seat.handle]}
        shots={[]}
        work={[{ code: "ch1" }]}
        claims={claims}
        actions={actions()}
        onOpen={noop}
        onWrite={noop}
      />,
    );
    expect(words(html)).toContain("Assigned ch1");
    expect(words(html)).toContain("Reserved ch1");
    expect(words(html)).toContain("The whole project folder");
    expect(words(html)).not.toContain("film folder");
    expect(html).toContain('aria-label="Reserved: Work ch1"');
  });

  it("offers to resume only an agent that the app's end cut off", () => {
    const snapshot = filmSnapshot();
    const withOpus = (change: Partial<StudioSeat>) => {
      const seats = snapshot.seats.map((seat) =>
        seat.handle === "opus" ? { ...seat, ...change } : seat,
      );
      return words(cardOf(crew(pageOf({ ...snapshot, seats })), "opus"));
    };
    const cut = withOpus({ state: "stopped", interrupted: true });
    expect(cut).toContain("Resume");
    expect(cut).toContain("2 messages waiting");
    expect(cut).not.toContain("Hand over");
    expect(withOpus({ state: "stopped" })).not.toContain("Resume");
  });

  it("says when a resumed agent did not go on", async () => {
    const api = (status: string, resumeTask = vi.fn(async () => undefined)) => ({
      resumeTask,
      getTask: async () => ({ status }),
    });
    const good = api("executing");
    expect(await resumeSeat("task-1", good)).toBeNull();
    expect(good.resumeTask).toHaveBeenCalledWith("task-1");
    expect(await resumeSeat("task-1", api("interrupted"))).toMatch(/could not go on/);
    const refused = vi.fn().mockRejectedValue(new Error("No access."));
    expect(await resumeSeat("task-1", api("interrupted", refused))).toBe("No access.");
  });

  it("shows what every agent does, holds and waits for", () => {
    const html = crew();
    preview(
      "crew",
      `<div class="fs-film-page"><div class="fs-film-body"><div class="fs-tabpanel">${html}</div></div></div>`,
      true,
    );
    const opus = words(cardOf(html, "opus"));
    expect(opus).toContain("Claude Code · Opus 5.6");
    expect(opus).toContain("Checking the drum against the measured drawing");
    expect(opus).toContain("Hand over 2 messages");
    expect(opus).toContain("model_v4.py");
    expect(opus).toContain("s1, s2");
    expect(cardOf(html, "opus")).toContain('class="work-sweep"');
    expect(words(cardOf(html, "light"))).toContain("Open to answer");
    expect(words(cardOf(html, "light"))).not.toContain("Hand over");
    expect(words(cardOf(html, "codex"))).toContain("Conversation");
    expect(words(html)).toContain("Hand over to 2 agents");
  });

  it("says which agents stop for a pause, and which turns still come to their end", () => {
    const snapshot = filmSnapshot();
    const paused = { ...snapshot, film: { ...snapshot.film, paused: true } };
    expect(words(crew(pageOf(paused)))).toContain(
      "@opus and @codex finish the turns they are in. To end a turn now, choose Stop in the agent's menu.",
    );
    const asked = paused.seats.map((seat) =>
      seat.handle === "opus" ? { ...seat, pausing: true } : seat,
    );
    const pausing = crew(pageOf({ ...paused, seats: asked }));
    expect(words(pausing)).toContain(
      "@opus stops after its present step. @codex finishes the turn it is in.",
    );
    expect(words(cardOf(pausing, "opus"))).toContain("Pausing");
    expect(words(cardOf(pausing, "codex"))).not.toContain("Pausing");
    const seats = paused.seats.map((seat) => ({ ...seat, state: "idle" as const }));
    expect(words(cardOf(crew(pageOf(paused)), "opus"))).toContain("Working");
    expect(cardOf(crew(pageOf(paused)), "opus")).toContain('aria-label="Crew paused"');
    expect(crew()).not.toContain('aria-label="Crew paused"');
    const quiet = words(crew(pageOf({ ...paused, seats })));
    expect(words(cardOf(crew(pageOf({ ...paused, seats })), "opus"))).toContain("Paused");
    expect(quiet).toContain("The crew is paused");
    expect(quiet).not.toContain("the turn");
  });

  it("leaves what agents write to one another to the channel", () => {
    expect(words(crew())).not.toMatch(/Between agents|Your smoke/);
  });

  it("shows what the agents wrote, did and made in their own sessions", () => {
    const [seat] = filmSnapshot().seats;
    const update = { at: STUDIO_NOW, commands: 0, reads: 0, pages: 0, files: [], pictures: [] };
    const pictures = Array.from({ length: 11 }, (_, index) => ({
      id: `p${index}`,
      name: `test/ridge-${index}.jpg`,
      seen: index > 0,
    }));
    reads.updates = live([
      { ...update, id: "u2", seatId: seat.id, commands: 4, pictures },
      { ...update, id: "u1", seatId: seat.id, text: "The **ridge** stands." },
      { ...update, id: "u0", seatId: "somebody-who-left", text: "Gone" },
    ]);
    const html = crew();
    const text = words(html.slice(html.indexOf("Latest work")));
    expect(text).toContain(`@${seat.handle}`);
    expect(text).toContain("Ran 4 commands, looked at 10 pictures, made 1 picture");
    expect(text).toContain("The ridge stands.");
    expect(text).not.toContain("Gone");
    expect(html).toContain('aria-label="Made ridge-0.jpg"');
    expect(html).toContain('aria-label="Looked at ridge-7.jpg"');
    expect(html).not.toContain("ridge-8.jpg");
    expect(text).toContain("Show 3 more pictures");

    reads.updates = live([]);
    expect(words(crew())).toContain("What the agents write about their work");
    reads.updates = live(null, { error: "The list could not be read." });
    expect(words(crew())).toContain("The list could not be read.");
  });

  it("shows a picture of the project where the text names it, and no other", () => {
    const [seat] = filmSnapshot().seats;
    const text = [
      "Generated.",
      "![A red boat](./red%20boat.png)",
      "![Elsewhere](https://example.com/red%20boat.png)",
      "![Unknown](other.png)",
    ].join("\n\n");
    reads.updates = live([
      {
        id: "u1",
        seatId: seat.id,
        at: STUDIO_NOW,
        text,
        commands: 2,
        reads: 0,
        pages: 0,
        files: [],
        pictures: [{ id: "p1", name: "red boat.png", seen: false, inText: true }],
      },
    ]);
    const html = crew();
    expect(html.match(/fs-text-picture/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Open A red boat"');
    expect(html).not.toContain("[A red boat]");
    expect(html).toContain("[Elsewhere]");
    expect(html).toContain("[Unknown]");
    expect(html).not.toContain("example.com");
    // Not once more under the text.
    expect(html).not.toContain("fs-update-pictures");
    expect(words(html)).toContain("Ran 2 commands");
    expect(words(html)).not.toContain("made 1 picture");
  });

  it("keeps a place under the text for each sound of an update", () => {
    const [seat] = filmSnapshot().seats;
    const base = { seatId: seat.id, at: STUDIO_NOW, commands: 0, reads: 0, pages: 0, pictures: [] };
    reads.updates = live([
      { ...base, id: "u1", text: "Saved a.mp3", files: [], sounds: [{ id: "s1", name: "a.mp3" }] },
      { ...base, id: "u2", text: "Nothing yet", files: [] },
    ]);
    expect(crew().match(/fs-sound-place/g)).toHaveLength(1);
  });

  it("sends words selected in the latest work to the agent that wrote them, as a quote", async () => {
    const snapshot = filmSnapshot();
    const [seat] = snapshot.seats;
    const request = vi.fn(async () => ({ ok: true as const, value: undefined }));
    const notify = vi.fn();
    reads.updates = live(
      [{ at: STUDIO_NOW, commands: 0, reads: 0, pages: 0, files: [], pictures: [] }].map(
        (update) => ({ ...update, id: "u1", seatId: seat.id, text: "The cuts fall." }),
      ),
    );
    const html = crew(
      pageOf(snapshot, { actions: actions({ request: request as never }), notify }),
    );
    expect(html).toContain(`data-reply-source="" data-reply-seat-id="${seat.id}"`);

    const from = (replySeatId: string) => ({ dataset: { replySeatId } }) as unknown as HTMLElement;
    const { agentName, note, onReply } = quoting.props;
    expect(typeof agentName === "function" && agentName(from(seat.id))).toBe(`@${seat.handle}`);
    expect(note?.(from(seat.id))).toContain(`@${seat.handle}`);
    const reply = (text: string, source = from(seat.id)) =>
      onReply(text, { message: "cuts fall" }, false, source);
    await expect(reply("Where?")).resolves.toBe(true);
    expect(request).toHaveBeenCalledWith(`message-quote:${seat.id}`, "messages.send", {
      filmId: snapshot.film.id,
      body: "> cuts fall\n\nWhere?",
      toSeatIds: [seat.id],
      toEveryone: false,
    });
    expect(notify).toHaveBeenCalledOnce();

    // What can't be sent says why, and what was typed stays in the box.
    await expect(reply("x".repeat(8_000))).resolves.toContain("8,000 characters");
    await expect(reply("Where?", from("somebody-who-left"))).resolves.toContain("left the crew");
    expect(request).toHaveBeenCalledOnce();
    request.mockResolvedValueOnce({ ok: false, error: "The project is archived." } as never);
    await expect(reply("Where?")).resolves.toBe("The project is archived.");
    expect(notify).toHaveBeenCalledOnce();
  });

  it("starts with one button when there is nobody", () => {
    const text = words(crew(pageOf(emptyFilmSnapshot())));
    expect(text).not.toContain("Latest work");
    expect(text).toContain("No agents yet");
    expect(text).toContain("Add agent");
  });

  it("shows an error on the card it belongs to", () => {
    const html = crew(
      pageOf(undefined, {
        actions: actions({
          errorOf: (key) => (key === "seat-deliver:seat-checker" ? "It did not start." : null),
        }),
      }),
    );
    expect(cardOf(html, "checker")).toContain("It did not start.");
    expect(cardOf(html, "opus")).not.toContain("It did not start.");
  });
});

describe("channel", () => {
  const channel = (page = pageOf(), rest = {}) =>
    renderToStaticMarkup(<ChannelPanel {...page} draft={null} onDraftDone={noop} {...rest} />);

  it("puts notices in a row behind one line, and a failed job beside it", () => {
    const snapshot = filmSnapshot();
    const [first] = snapshot.messages;
    const notice = (seq: number, body: string, forDirector = false) => ({
      ...first,
      id: `notice-${seq}`,
      seq,
      kind: "system" as const,
      toEveryone: false,
      fromSeatId: null,
      forDirector,
      body,
    });
    snapshot.messages = [
      first,
      notice(101, 'The job "a" on Lambda 1 is over.'),
      notice(102, 'The job "b" on Lambda 1 is over.'),
      notice(103, 'The job "c" on Lambda 1 did not finish. Its log says why.', true),
    ];
    const html = channel(pageOf(snapshot));
    expect(words(html)).toContain("2 jobs finished");
    expect(html).toContain('aria-expanded="false"');
    expect(words(html)).not.toContain('"a" on Lambda 1');
    expect(words(html)).toMatch(/c.* on Lambda 1 did not finish/);
  });

  it("shows who speaks to whom, about what, and what waits", () => {
    const html = channel(undefined, { onClose: noop });
    preview(
      "channel",
      `<aside class="fs-channel-side" style="width:340px;height:100vh">${html}</aside>`,
      true,
    );
    const text = words(html);
    expect(html).toMatch(/@checker<\/span><\/span><svg[^>]*aria-label="to"[\s\S]*?@light/);
    expect(text).toContain("Not handed over to @opus yet.");
    expect(text).toContain("Read by @light.");
    expect(text).toContain("1 message for you");
    expect(text).toContain("Answer @light");
    expect(text).toContain("Yesterday");
    expect(html).toContain("<code>density</code>");
    expect(html).toContain("&lt;b&gt;Not&lt;/b&gt; bold.");
    expect(html).toContain('aria-label="Close the channel"');
  });

  it("names those a message starts and those who get it later", () => {
    expect(words(channel())).toContain("Starts @checker. @opus gets it next.");
  });

  it("offers to tell the others only what the person wrote to some of the crew", () => {
    const { messages, seats } = filmSnapshot();
    const own = {
      ...messages[0],
      kind: "message" as const,
      fromSeatId: null,
      toSeatIds: [seats[0].id],
      toEveryone: false,
      pictures: undefined,
      body: "Small renders on this computer are fine.",
    };
    const offered = (change: object) =>
      channel(pageOf(filmSnapshot({ messages: [{ ...own, ...change }] }))).includes(
        'aria-label="Tell the other agents too"',
      );
    expect(offered({})).toBe(true);
    expect(offered({ toEveryone: true, toSeatIds: [] })).toBe(false);
    expect(offered({ toSeatIds: seats.map((seat) => seat.id) })).toBe(false);
    expect(offered({ fromSeatId: seats[1].id })).toBe(false);
    expect(offered({ pictures: ["1.png"] })).toBe(false);
  });

  it("offers earlier messages only when there can be some", () => {
    expect(channel()).not.toContain("Show earlier messages");
    const [first] = filmSnapshot().messages;
    const many = Array.from({ length: 200 }, (_, index) => ({
      ...first,
      id: `many-${index}`,
      seq: index + 50,
    }));
    expect(channel(pageOf(filmSnapshot({ messages: many })))).toContain("Show earlier messages");
  });

  it("says what is missing when the film is new", () => {
    const html = channel(pageOf(emptyFilmSnapshot()));
    expect(words(html)).toContain("Add an agent first.");
    expect(html).toMatch(/<textarea[^>]*disabled/);
    expect(html).not.toContain("Who gets the message");
  });

  it("keeps the whole draft blocked until removed recipients and shots are reviewed", () => {
    const { seats, shots, messages, film } = filmSnapshot();
    const key = "draft-under-review";
    const draw = (gone: "agent" | "shot" | null) =>
      renderToStaticMarkup(
        <ChannelComposer
          filmId={film.id}
          draftKey={key}
          seats={gone === "agent" ? seats.slice(1) : seats}
          shots={gone === "shot" ? [] : shots}
          messages={messages}
          actions={actions()}
        />,
      );
    const send = (html: string) => html.match(/<button[^>]*aria-label="Send \(Enter\)"[^>]*>/)?.[0];
    messageBoxes.change(key, () => ({
      body: "Review this scene.",
      to: { everyone: false, seatIds: [seats[0].id, seats[1].id] },
      shotId: shots[0].id,
    }));
    try {
      expect(send(draw(null))).not.toContain("disabled");
      expect(send(draw("agent"))).toContain("disabled");
      expect(draw("agent")).toContain("Remove former recipients");
      expect(send(draw("shot"))).toContain("disabled");
      expect(draw("shot")).toContain("Remove missing shot");
      expect(draw("shot")).toContain("Review this scene.");
    } finally {
      messageBoxes.change(key, () => NO_DRAFT);
    }
  });

  it("shows pasted pictures, which can be sent without words", () => {
    const { seats, shots, messages, film } = filmSnapshot();
    const key = "draft-with-picture";
    const draw = () =>
      renderToStaticMarkup(
        <ChannelComposer
          filmId={film.id}
          draftKey={key}
          seats={seats}
          shots={shots}
          messages={messages}
          actions={actions()}
        />,
      );
    const send = () => draw().match(/<button[^>]*aria-label="Send \(Enter\)"[^>]*>/)?.[0];
    const to = { everyone: true, seatIds: [] };
    const picture = { id: "p", file: new File(["x"], "a.png"), url: "blob:picture" };
    try {
      messageBoxes.change(key, () => ({ body: "", to }));
      expect(send()).toContain("disabled");
      messageBoxes.change(key, () => ({ body: "", to, pictures: [picture] }));
      expect(send()).not.toContain("disabled");
      expect(draw()).toContain('src="blob:picture"');
      expect(draw()).toContain("Remove picture 1");
      const remote = seats.filter((seat) => seat.runtime.kind === "server");
      expect(remote.length).toBeGreaterThan(0);
      expect(words(draw())).toContain("on a server and can't see pictures.");
    } finally {
      messageBoxes.change(key, () => NO_DRAFT);
    }
  });

  it("shows the pictures of a message, also of one without words", () => {
    const snapshot = filmSnapshot();
    const [first] = snapshot.messages;
    const message = { ...first, fromSeatId: null, body: "", pictures: ["picture-1.png"] };
    const html = channel(pageOf(filmSnapshot({ messages: [message] })));
    expect(html).toContain('aria-label="Open picture-1.png"');
    expect(html).not.toContain("fs-message-body");
  });

  it("keeps musectl quota checks separate from opt-in video requests", () => {
    const muse = STUDIO_MEDIA.find((provider) => provider.id === "musectl")!;
    expect(muse.connection).toBe("local");
    expect(muse.name).toContain("experimental");
    for (const ability of muse.abilities) {
      const tool = ability.tools[0];
      const draft = mediaRequest(muse, ability.request, tool, "My brief");
      expect(draft).toContain(tool);
      expect(draft.endsWith("My brief")).toBe(true);
      if (tool === "musectl_auth_status" || tool === "musectl_get_credits") {
        expect(draft).toContain("Do not generate media");
      } else {
        expect(draft).toContain("Ask me before uploading or spending quota");
      }
    }
  });

  it.each(["audio", "image", "video"] as const)(
    "drafts a native Gemini %s request with the brief",
    (kind) => {
      const draft = geminiMediaRequest(kind, "My brief");
      expect(draft).toContain(`gemini_create_media (kind="${kind}")`);
      expect(draft).toContain("wait for approval");
      expect(draft.endsWith("My brief")).toBe(true);
    },
  );

  it("drafts provider-specific media requests without replacing the brief", () => {
    const [fal, cloud, eleven] = STUDIO_MEDIA;
    const brief = "A harbor at night";
    const video = mediaRequest(fal, "Generate a video", "submit_job", brief);
    expect(video).toContain("fal.ai MCP (submit_job)");
    expect(video).toContain("without resubmitting");
    expect(video.endsWith(brief)).toBe(true);
    const speech = mediaRequest(cloud, "Record narration", "creative_generate_speech", brief);
    expect(speech).toContain("ElevenLabs Cloud MCP (creative_generate_speech)");
    expect(speech).toContain("estimate_only");
    expect(speech).toContain("creative_get_flow_run_status");
    expect(speech).not.toContain("configured media folder");
    const transcript = mediaRequest(cloud, "Transcribe", "creative_transcribe_audio", brief);
    expect(transcript).toContain("without polling");
    const voice = mediaRequest(eleven, "Record narration", "text_to_speech", brief);
    expect(voice).toContain("ElevenLabs (legacy local) MCP (text_to_speech)");
    expect(voice.endsWith(brief)).toBe(true);
  });

  it("writes to one agent without asking for whom", () => {
    const { seats, shots, messages, film } = filmSnapshot();
    const html = renderToStaticMarkup(
      <ChannelComposer
        filmId={film.id}
        draftKey="one"
        seats={seats}
        shots={shots}
        messages={messages}
        actions={actions()}
        only={seats[3]}
      />,
    );
    expect(html).toContain('aria-label="Message to @checker"');
    expect(html).not.toContain("Everyone");
    expect(html).toContain(">Media</button>");
    expect(words(html)).toContain("Starts @checker.");
  });
});

describe("conversation on a server", () => {
  const seat = filmSnapshot().seats[2];
  const sheet = () =>
    renderToStaticMarkup(<ConversationSheet {...pageOf()} seat={seat} onClose={noop} />);

  it("shows prompt, text, tools and the lost connection", () => {
    const html = sheet();
    preview("conversation", html);
    const text = words(html);
    expect(text).toContain("Render s4 on this machine and fill the gaps.");
    expect(text).toContain("nvidia-smi");
    expect(text).toContain("4 cards");
    expect(text).toContain("The connection is lost.");
    expect(text).toMatch(/Files .*Stop/);
  });

  it("shortens long rows of tools and never draws a program's text as HTML", () => {
    const events: StudioTurn["events"] = Array.from({ length: 9 }, (_, index) => ({
      type: "tool",
      id: `t${index}`,
      name: "Read",
      summary: `<img src=x onerror=alert(${index})>`,
    }));
    reads.turns = live([{ ...serverTurns()[0], events }]);
    const html = sheet();
    expect(words(html)).toContain("Show 5 earlier steps");
    expect(html).not.toContain("<img");
  });

  it("has words for nothing, loading and an error", () => {
    reads.turns = live([]);
    expect(words(sheet())).toContain("Nothing said yet");
    reads.turns = live(null, { loading: true });
    expect(words(sheet())).toContain("Loading the conversation…");
    reads.turns = live(null, { error: "No connection." });
    expect(words(sheet())).toMatch(/No connection\. .*Try again/);
  });

  it("asks for files both ways", () => {
    const html = renderToStaticMarkup(
      <ServerFilesDialog filmId="f" seat={seat} actions={actions()} onClose={noop} />,
    );
    preview("server-files", html);
    expect(words(html)).toMatch(/Send to the server .*Bring back changes/);
  });

  it("does not call a list whole that leaves files out", () => {
    const list = (count: number, more: number, both = false) =>
      words(
        renderToStaticMarkup(
          <AllFiles count={count} more={more} both={both} checked onChange={noop} />,
        ),
      ).trim();
    expect(list(3, 0)).toBe("All 3 files");
    expect(list(2_000, 13)).toMatch(/^The first 2000 files 13 more files differ on the server\./);
    expect(list(2_000, 1)).toContain("1 more file differs on the server.");
    // Bringing those back copies nothing, so looking again would show the same list.
    expect(list(2_000, 1)).not.toContain("until you replace them");
    expect(list(2_000, 1, true)).toContain("stay in this list until you replace them here.");
    expect(list(3, 0, true)).toBe("All 3 files");
  });
});

describe("adding an agent", () => {
  const dialog = () => renderToStaticMarkup(<AddAgentDialog {...pageOf()} onClose={noop} />);
  const agent = {
    id: "0b7f4c1e-0000-4000-8000-000000000001",
    program: "codex-acp" as const,
    name: "Codex ACP",
    enabled: true,
    variables: [],
    status: { state: "ready" as const, signIn: [] },
    options: [],
    choices: {},
  };

  it("asks for a yes to Full access before an added agent can be added", () => {
    reads.sources = sources({ agents: { agents: [agent], programs: [], chosen: null } });
    const html = dialog();
    preview("add-agent", html);
    expect(words(html)).toContain("It needs your yes to Full access.");
    expect(html).toMatch(/<input type="checkbox"\/>/);
    expect(html).toMatch(/<button type="submit"[^>]*disabled/);
    expect(html).toContain("messages of other agents wait until you hand them over");
    // @codex is taken in this film.
    expect(html).toContain('value="codex-2"');
  });

  it("says truly whether messages start the agent", () => {
    const model = (providerType: string) =>
      describeWaking({ kind: "provider", providerType, modelKey: "m" }, ["xai", "moa"]);
    expect(model("openai")).toContain("by itself, also while you are away");
    expect(model("moa")).toBe(
      "A model in this mixture could use your plan. Messages wait until you hand them over.",
    );
    expect(model("xai")).toBe(
      "This model runs on your plan, so messages of other agents wait until you hand them over.",
    );
    expect(describeWaking({ kind: "claude_code" }, [])).toContain("your own sign-in");
    expect(describeWaking({ kind: "claude_code" }, [], true)).toContain("use your plan, as you");
  });

  it("has Opus through Claude Code ready to add", () => {
    reads.sources = sources({
      claude: {
        enabled: true,
        newSession: { chosen: false },
        status: { installed: true, version: "9", supported: true, signedIn: true, method: null },
        limits: { state: "unchecked", windows: [] },
      } as unknown as AgentSourcesRead["claude"],
      agents: { agents: [agent], programs: [], chosen: null },
      providers: {
        currentProvider: "openai",
        currentModel: "",
        providers: [{ type: "openai", name: "OpenAI", configured: true }],
      },
    });
    const html = dialog();
    preview("add-agent-all", html);
    expect(html).toMatch(/<option value="opus" selected="">Opus 5.6/);
    // @opus is taken in this film.
    expect(html).toContain('value="opus-2"');
    expect(words(html)).toContain("@opus-2 starts with your first message.");
    expect(html).toMatch(/<button type="submit" class="fs-button primary md">/);
  });

  it("shows what is not ready with the step it needs", () => {
    reads.sources = sources({
      agents: { agents: [], programs: [{ program: "codex-acp", installed: true }], chosen: null },
      providers: { currentProvider: "openai", currentModel: "", providers: [] },
    });
    const text = words(dialog());
    expect(text).toContain("Installed here. Add it in Settings to use its sign-in.");
    expect(text).toContain("GLM (Z.AI)");
    expect(text).toContain("Choose what the agent works with.");
  });

  it("offers the sign-ins on servers, and those that need a step", () => {
    const html = renderToStaticMarkup(
      <RuntimePicker
        draft={{ ...NEW_RUNTIME, place: "server" }}
        onChange={noop}
        read={sources()}
        models={{ models: null, error: null, retry: noop }}
        machines={live(machinesSnapshot())}
        openSettings={noop}
        onSignIn={noop}
      />,
    );
    preview("server-picker", `<div style="width:560px;padding:24px">${html}</div>`);
    const text = words(html);
    expect(text).toContain("Codex on Lambda 1");
    expect(text).toMatch(/Second account · Workshop .*Sign in…/);
    expect(text).toContain("Add a sign-in…");
  });

  it("shows a sign-in that needs a step and the way to do it", () => {
    const { accounts, machines } = machinesSnapshot();
    const account = accounts.find((entry) => entry.status.signedIn !== true);
    const html = renderToStaticMarkup(
      <SignInDialog
        account={account}
        machines={machines}
        accounts={accounts}
        actions={actions()}
        onClose={noop}
      />,
    );
    preview("sign-in", html);
    expect(words(html)).toMatch(/Run this in your own terminal .*Check again/);
    const form = renderToStaticMarkup(
      <SignInDialog machines={machines} accounts={[]} actions={actions()} onClose={noop} />,
    );
    expect(words(form)).toContain("CoWork OS keeps no password or token of it.");
    expect(form).toContain('value="Claude Code"');
  });
});

describe("Studio markdown", () => {
  const sample = [
    "**Alıntı:**",
    "Masada bir iz vardı.",
    "",
    "✅ **Kısmen kabul:** Yeni ayrıntıyı koru.",
    "",
    "❌ **Reddedilen kısımlar:**",
    "- İlk cümle",
    "- İkinci *cümle*",
  ].join("\n");

  it("shows emphasis, line breaks and lists in the channel", () => {
    const snapshot = filmSnapshot();
    snapshot.messages = [{ ...snapshot.messages[2], body: sample }];
    const html = renderToStaticMarkup(
      <ChannelPanel {...pageOf(snapshot)} draft={null} onDraftDone={noop} />,
    );
    expect(html).toContain("<strong>Alıntı:</strong><br/>");
    expect(html).toContain("✅ <strong>Kısmen kabul:</strong>");
    expect(html).toContain("❌ <strong>Reddedilen kısımlar:</strong>");
    expect(html).toContain("<li>İlk cümle</li>");
    expect(html).toContain("<li>İkinci <em>cümle</em></li>");
    expect(html).not.toContain("**");
    expect(snapshot.messages[0].body).toBe(sample);
  });

  it("keeps literal code, highlights known mentions in prose, and wraps tables", () => {
    const html = renderToStaticMarkup(
      <StudioMarkdown
        handles={new Set(["editor"])}
        text={[
          "@editor, @guest and user@editor in `@editor`",
          "",
          "| First | Next |",
          "| --- | --- |",
          "| 1 | 2 |",
          "",
          "```md",
          "**literal**",
          "```",
        ].join("\n")}
      />,
    );
    expect(html.match(/<strong>@editor<\/strong>/g)).toHaveLength(1);
    expect(html).toContain("<code>@editor</code>");
    expect(html).toContain("**literal**");
    expect(html).toContain('class="markdown-table-wrapper"');
    expect(html).toContain("<td>2</td>");
  });

  it("shows URL destinations, keeps keyboard focus and never loads remote images or raw HTML", () => {
    const text =
      "[Notes](https://example.com/note) ![Cover](https://example.com/cover.jpg) <b>text</b> [file](./example.md)";
    const html = renderToStaticMarkup(<StudioMarkdown text={text} tabIndex={-1} />);
    expect(html).toContain('href="https://example.com/note"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain(">https://example.com/note</a>");
    expect(html).toContain("&lt;b&gt;text&lt;/b&gt;");
    expect(html).toContain("[Cover]");
    expect(html).not.toMatch(/<img|src=|href="\.\/|<b>/);
    expect(renderToStaticMarkup(<StudioMarkdown text={text} inert />)).not.toContain("href=");
  });

  it("offers a source view for Markdown and leaves code documents literal", () => {
    const md = renderToStaticMarkup(<OutputText path="docs/Example.MARKDOWN" text={sample} />);
    expect(md).toContain("Show source");
    expect(md).toContain("<strong>Alıntı:</strong>");
    const code = renderToStaticMarkup(<OutputText path="report.py" text={sample} />);
    expect(code).toContain("**Alıntı:**");
    expect(code).not.toContain("Show source");
  });
});
