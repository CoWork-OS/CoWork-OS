/** The crew, the channel and their dialogs as markup. Rules in words are in crew-model.test.ts. */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioFilmSnapshot, StudioTurn } from "../../../../shared/studio";
import type { StudioActions, StudioRead } from "../../../state/film-studio-store";
import { AddAgentDialog, describeWaking } from "../AddAgentDialog";
import { NEW_RUNTIME } from "../agent-runtime";
import { AgentCard } from "../AgentCard";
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

const reads = vi.hoisted(() => ({ turns: null as unknown, sources: null as unknown }));
vi.mock("react-dom", async (load) => ({
  ...(await load<typeof import("react-dom")>()),
  createPortal: (children: ReactNode) => children,
}));
vi.mock("../../../state/film-studio-store", async (load) => ({
  ...(await load<typeof import("../../../state/film-studio-store")>()),
  useStudioTurns: () => reads.turns,
}));
vi.mock("../use-agent-sources", async (load) => ({
  ...(await load<typeof import("../use-agent-sources")>()),
  useAgentSources: () => reads.sources,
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
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("crew", () => {
  const crew = (page = pageOf()) => renderToStaticMarkup(<CrewTab {...page} />);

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

  it("shows direct exchanges in order, without owner-only notes or broadcasts", () => {
    const html = crew();
    const text = words(html.split("Between agents").at(-1)!);
    expect(text).toContain("2 recent messages");
    expect(text).toMatch(/@checker @light Read .*Your smoke.*@codex @opus Waiting .*Please use/);
    expect(text).not.toMatch(/We draw|s1 is complete|Render s4 started|Two looks/);
    expect(html).toContain('class="fs-exchange"');
    expect(html).toContain("<code>density</code>");
    expect(html).toContain("&lt;b&gt;Not&lt;/b&gt;");
    expect(html).not.toContain("<b>Not</b>");
  });

  it("shows each recipient's actual receipt and leaves missing receipts unlabelled", () => {
    const snapshot = filmSnapshot();
    const message = snapshot.messages[2];
    snapshot.messages = [
      {
        ...message,
        fromSeatId: "removed",
        toSeatIds: ["seat-light", "seat-codex", "seat-opus", "left"],
        deliveries: [
          { seatId: "seat-light", state: "delivered", at: STUDIO_NOW },
          { seatId: "seat-codex", state: "waiting", at: STUDIO_NOW },
          { seatId: "seat-opus", state: "read", at: STUDIO_NOW },
        ],
      },
    ];
    const text = words(crew(pageOf(snapshot)))
      .split("Between agents")
      .at(-1);
    expect(text).toContain(
      "1 recent message Former agent @light Delivered @codex Waiting @opus Read Former agent",
    );
    expect(text?.match(/\b(Delivered|Waiting|Read)\b/g)).toHaveLength(3);
  });

  it("keeps the most recent six direct messages and never reorders the snapshot", () => {
    const snapshot = filmSnapshot();
    const message = snapshot.messages[2];
    snapshot.messages = Array.from({ length: 8 }, (_, i) => ({
      ...message,
      seq: 8 - i,
      id: "m" + i,
      body: "Text-" + (8 - i),
    }));
    const html = crew(pageOf(snapshot));
    expect(html.match(/<details class="fs-exchange"/g)).toHaveLength(6);
    expect(html).not.toMatch(/Text-[12]/);
    expect(html.indexOf("Text-3")).toBeLessThan(html.indexOf("Text-8"));
    expect(snapshot.messages[0].seq).toBe(8);
    snapshot.messages = [
      { ...message, fromSeatId: null },
      { ...message, kind: "system" },
      { ...message, toEveryone: true },
    ];
    expect(crew(pageOf(snapshot))).not.toContain("Between agents");
  });

  it("starts with one button when there is nobody", () => {
    const text = words(crew(pageOf(emptyFilmSnapshot())));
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

  it("uses the same emphasis, line breaks and list in Crew and Channel", () => {
    const snapshot = filmSnapshot();
    snapshot.messages = [{ ...snapshot.messages[2], body: sample }];
    const page = pageOf(snapshot);
    const crew = renderToStaticMarkup(<CrewTab {...page} />);
    const channel = renderToStaticMarkup(
      <ChannelPanel {...page} draft={null} onDraftDone={noop} />,
    );
    for (const html of [crew, channel]) {
      expect(html).toContain("<strong>Alıntı:</strong><br/>");
      expect(html).toContain("✅ <strong>Kısmen kabul:</strong>");
      expect(html).toContain("❌ <strong>Reddedilen kısımlar:</strong>");
      expect(html).toContain("<li>İlk cümle</li>");
      expect(html).toContain("<li>İkinci <em>cümle</em></li>");
      expect(html).not.toContain("**");
    }
    expect(crew).toContain('class="fs-exchange-preview">Alıntı: Masada bir iz vardı.');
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
