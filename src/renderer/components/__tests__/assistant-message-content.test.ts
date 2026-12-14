import { describe, expect, it } from "vitest";
import { parseAssistantMessageSegments } from "../AssistantMessageContent";
import { cleanAssistantMessageForDisplay } from "../MainContent/markdown-normalization";
import {
  sanitizeToolCallTextFromAssistant,
  responseLooksLikeUnexecutedToolCall,
} from "../../../shared/tool-call-text-sanitizer";

it("keeps ordinary Markdown intact after removing private tool results", () => {
  const markdown = "## Summary\n\n- One\n- Two";
  expect(parseAssistantMessageSegments(markdown + "\n<tool_result>private</tool_result>")).toEqual([
    { type: "markdown", content: markdown },
  ]);
});

it("recognizes an indented uppercase answer fence even without other directives", () => {
  const segments = parseAssistantMessageSegments("About\n  ```COWORK-UI\n{}\n  ```");
  expect(segments[1]).toMatchObject({ type: "answer_surface", source: "{}", closed: true });
});

it.each([
  ["quoted XML", "> Example\n> ```xml\n> <parameters>x</parameters>\n> ```"],
  ["list XML", "- ```xml\n  <parameters>x</parameters>\n  ```"],
  [
    "recipient example",
    'Example format:\nassistant to=read_file\n```json\n{"path":"file.txt"}\n```',
  ],
  ["tilde example containing a Markdown fence", "~~~~text\n```md\n# Example\n```\n~~~~"],
  ["different inline backtick runs", "Use ``a ``` b <parameters>x</parameters> c `` here."],
  ["multiline inline example", "Example `a\n<parameters>x</parameters>\nb`."],
])("preserves %s in live and persisted assistant messages", (_kind, message) => {
  const persisted = sanitizeToolCallTextFromAssistant(message).text;
  expect(persisted).toBe(message);
  for (const source of [message, persisted]) {
    const displayed = cleanAssistantMessageForDisplay(source);
    expect(displayed).toBe(message);
    expect(parseAssistantMessageSegments(displayed)).toEqual([
      { type: "markdown", content: message },
    ]);
  }
});

it.each([
  ["<tool_result>\n```text\ninternal output\n```\n</tool_result>", "internal output"],
  ['<tool_call>\n```json\n{"name":"read_file","arguments":{}}\n```\n</tool_call>', '"name"'],
  ['assistant to=read_file\n```json\n{"path":"file.txt"}\n```', "assistant to="],
])("suppresses a complete protocol frame on live display and reload", (frame, leaked) => {
  const input = "Before\n" + frame + "\nAfter";
  const persisted = sanitizeToolCallTextFromAssistant(input).text;
  for (const source of [input, persisted]) {
    const displayed = cleanAssistantMessageForDisplay(source);
    expect(displayed).toMatch(/^Before\s+After$/);
    expect(displayed).not.toContain(leaked);
  }
});

it("keeps the contents of an incomplete tool-result stream out of the timeline", () => {
  const partial = "Checking.\n<tool_result>\n```text\nprivate tool output";
  expect(cleanAssistantMessageForDisplay(partial)).toBe("Checking.");
  expect(sanitizeToolCallTextFromAssistant(partial).text).toBe("Checking.");
});

it("distinguishes inline backtick runs and recognizes real calls after a quoted fence", () => {
  expect(
    responseLooksLikeUnexecutedToolCall(
      'Use ``a ``` b <tool_call>{"name":"x"}</tool_call> c `` here.',
    ),
  ).toBe(false);
  expect(
    responseLooksLikeUnexecutedToolCall(
      '> ```xml\n> <tool_call>{"name":"example"}</tool_call>\n\n<tool_call>{"name":"real"}</tool_call>',
    ),
  ).toBe(true);
});

it("keeps literal JSON and tool protocol documentation through timeline cleaning and redisplay", () => {
  const message = [
    "Example payloads",
    "```json",
    '{"tool":"hammer"}',
    "```",
    "```xml",
    '<tool_call><parameters>{"length":2}</parameters></tool_call>',
    "```",
    "~~~json",
    '{"tool":"search","glob":"**/*.ts","docs":"https://example.com"}',
    "~~~",
    "```md",
    "## Request format",
    '<tool_call>{"name":"search","arguments":{}}</tool_call>',
    "```",
  ].join("\n");
  const displayed = cleanAssistantMessageForDisplay(message);
  expect(displayed).toBe(message);
  expect(parseAssistantMessageSegments(displayed)).toEqual([
    { type: "markdown", content: message },
  ]);
  expect(cleanAssistantMessageForDisplay(displayed)).toBe(message);
});

describe("AssistantMessageContent", () => {
  it("splits markdown and video directives", () => {
    const segments = parseAssistantMessageSegments(
      'Here is the clip.\n\n::video{path="artifacts/demo.mp4" title="Demo clip" muted=true loop=false}\n\nWrap up.',
    );

    expect(segments).toHaveLength(3);
    expect(segments[0]).toMatchObject({ type: "markdown" });
    expect(segments[1]).toMatchObject({
      type: "video",
      directive: {
        path: "artifacts/demo.mp4",
        title: "Demo clip",
        muted: true,
        loop: false,
      },
    });
    expect(segments[2]).toMatchObject({ type: "markdown" });
  });

  it("returns a compact error segment for malformed directives", () => {
    const segments = parseAssistantMessageSegments('::video{title="Missing path"}');
    expect(segments).toEqual([
      {
        type: "video_error",
        raw: '::video{title="Missing path"}',
        error: "Video embed requires a path",
      },
    ]);
  });

  it("splits markdown and html directives", () => {
    const segments = parseAssistantMessageSegments(
      'Here is the diagram.\n\n::html{path="artifacts/diagram.html" title="Architecture diagram"}\n\nWrap up.',
    );

    expect(segments).toHaveLength(3);
    expect(segments[0]).toMatchObject({ type: "markdown" });
    expect(segments[1]).toMatchObject({
      type: "html",
      directive: {
        path: "artifacts/diagram.html",
        title: "Architecture diagram",
      },
    });
    expect(segments[2]).toMatchObject({ type: "markdown" });
  });

  it("returns a compact error segment for malformed html directives", () => {
    const segments = parseAssistantMessageSegments('::html{title="Missing path"}');
    expect(segments).toEqual([
      {
        type: "html_error",
        raw: '::html{title="Missing path"}',
        error: "HTML embed requires a path",
      },
    ]);
  });

  it("splits markdown and rich frame directives", () => {
    const segments = parseAssistantMessageSegments(
      'Here is the portfolio view.\n\n::frame{path="artifacts/portfolio.html" title="Portfolio distribution" kind="chart" height="560" aspectRatio="16 / 9" chrome=true}\n\nThe concentration is visible.',
    );

    expect(segments).toHaveLength(3);
    expect(segments[0]).toMatchObject({ type: "markdown" });
    expect(segments[1]).toMatchObject({
      type: "frame",
      directive: {
        path: "artifacts/portfolio.html",
        title: "Portfolio distribution",
        kind: "chart",
        height: "560",
        aspectRatio: "16 / 9",
        chrome: true,
      },
    });
    expect(segments[2]).toMatchObject({ type: "markdown" });
  });

  it("renders inline html after a frame directive as a rich frame source", () => {
    const html = [
      "<!doctype html>",
      "<html>",
      "<head><title>Sync status</title></head>",
      "<body>",
      "<div>Bank of America synced</div>",
      "</body>",
      "</html>",
    ].join("\n");
    const segments = parseAssistantMessageSegments(
      `Sync details:\n\n::frame{title="Provider status" kind="progress" height="420"}\n\`\`\`html\n${html}\n\`\`\`\n\nDone.`,
    );

    expect(segments).toHaveLength(3);
    expect(segments[0]).toMatchObject({ type: "markdown", content: "Sync details:\n" });
    expect(segments[1]).toMatchObject({
      type: "frame_source",
      html,
      directive: {
        title: "Provider status",
        kind: "progress",
        height: "420",
      },
    });
    expect(segments[2]).toMatchObject({ type: "markdown", content: "\nDone." });
  });

  it("returns a compact error segment for malformed frame directives", () => {
    const segments = parseAssistantMessageSegments('::frame{title="Missing path"}');
    expect(segments).toEqual([
      {
        type: "html_error",
        raw: '::frame{title="Missing path"}',
        error: "Frame embed requires a path",
      },
    ]);
  });

  it("renders rich-frame tags as frame directives instead of markdown", () => {
    const segments = parseAssistantMessageSegments(
      '<rich-frame src="artifacts/investment-performance.html" kind="chart" height="720" title="Investment performance">\n</rich-frame>',
    );

    expect(segments).toEqual([
      {
        type: "frame",
        raw: '<rich-frame src="artifacts/investment-performance.html" kind="chart" height="720" title="Investment performance">',
        directive: {
          path: "artifacts/investment-performance.html",
          title: "Investment performance",
          kind: "chart",
          height: "720",
          aspectRatio: undefined,
          chrome: false,
        },
      },
    ]);
  });

  it("renders full html form fences as interactive source previews", () => {
    const html = [
      "<!doctype html>",
      "<html>",
      "<head><title>Demand letter details</title></head>",
      "<body>",
      "<form>",
      '<label>Matter title <textarea name="title"></textarea></label>',
      '<button type="submit">Continue</button>',
      "</form>",
      "</body>",
      "</html>",
    ].join("\n");
    const segments = parseAssistantMessageSegments(
      `Answer in the form.\n\n\`\`\`html\n${html}\n\`\`\`\n\nThen I will draft the intake.`,
    );

    expect(segments).toHaveLength(3);
    expect(segments[0]).toMatchObject({ type: "markdown", content: "Answer in the form.\n" });
    expect(segments[1]).toMatchObject({
      type: "html_source",
      title: "Demand letter details",
      html,
    });
    expect(segments[2]).toMatchObject({
      type: "markdown",
      content: "\nThen I will draft the intake.",
    });
  });

  it("keeps small html snippets as markdown code fences", () => {
    const segments = parseAssistantMessageSegments("```html\n<span>Label</span>\n```");
    expect(segments).toEqual([
      {
        type: "markdown",
        content: "```html\n<span>Label</span>\n```",
      },
    ]);
  });

  it("sanitizes leaked tool transcript prefixes before segment parsing", () => {
    const segments = parseAssistantMessageSegments(
      'Tackling: {"id":"call_skill_list","tool":"skill_list","input":{}} <tool name="skill_list">{}</tool>\n{"description":"Real content"}',
    );

    expect(segments).toEqual([
      {
        type: "markdown",
        content: 'Tackling:\n{"description":"Real content"}',
      },
    ]);
  });

  it("extracts long osascript command failures into a scrollable command segment", () => {
    const command = [
      "Command failed: osascript",
      ...Array.from({ length: 30 }, (_, index) => `-e set value${index} to "${index}"`),
    ].join(" ");

    const segments = parseAssistantMessageSegments(
      `Today failed.\n\n- ${command}\n\nI can retry with a smaller query.`,
    );

    expect(segments).toHaveLength(3);
    expect(segments[0]).toMatchObject({ type: "markdown", content: "Today failed.\n" });
    expect(segments[1]).toMatchObject({
      type: "command_excerpt",
      label: "Command failed: osascript",
      text: expect.stringContaining("Command failed: osascript"),
    });
    expect(segments[1]).toMatchObject({
      text: expect.stringContaining('-e set value29 to "29"'),
    });
    expect(segments[2]).toMatchObject({
      type: "markdown",
      content: "\nI can retry with a smaller query.",
    });
  });

  it("does not absorb the next normal markdown bullet after a command excerpt", () => {
    const command = [
      "Command failed: osascript",
      ...Array.from({ length: 12 }, (_, index) => `-e set value${index} to "${index}"`),
    ].join(" ");

    const segments = parseAssistantMessageSegments(`- ${command}\n- Retry with a shorter query.`);

    expect(segments).toHaveLength(2);
    expect(segments[0]).toMatchObject({
      type: "command_excerpt",
      text: expect.not.stringContaining("Retry with a shorter query"),
    });
    expect(segments[1]).toEqual({
      type: "markdown",
      content: "- Retry with a shorter query.",
    });
  });

  it("keeps short osascript mentions in normal markdown", () => {
    const segments = parseAssistantMessageSegments("Run `osascript -e 'return 1'` manually.");
    const commandOnlySegments = parseAssistantMessageSegments("osascript -e 'return 1'");

    expect(segments).toEqual([
      {
        type: "markdown",
        content: "Run `osascript -e 'return 1'` manually.",
      },
    ]);
    expect(commandOnlySegments).toEqual([
      {
        type: "markdown",
        content: "osascript -e 'return 1'",
      },
    ]);
  });
});

describe("::model directives", () => {
  const TASK = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

  it("parses a model path, a Meshy task, or both", () => {
    const segments = parseAssistantMessageSegments(
      [
        "Here it is.",
        '::model{path="/work/models/chest.glb" task="' + TASK + '" title="Chest"}',
        '::model{task="' + TASK + '"}',
      ].join("\n"),
    );
    expect(segments.filter((segment) => segment.type === "model")).toEqual([
      {
        type: "model",
        raw: '::model{path="/work/models/chest.glb" task="' + TASK + '" title="Chest"}',
        directive: { path: "/work/models/chest.glb", task: TASK, title: "Chest" },
      },
      {
        type: "model",
        raw: '::model{task="' + TASK + '"}',
        directive: { path: undefined, task: TASK, title: undefined },
      },
    ]);
  });

  it("reports directives it cannot show", () => {
    const errors = parseAssistantMessageSegments(
      ['::model{title="Nothing"}', '::model{path="photo.png"}', '::model{task="../balance"}'].join(
        "\n",
      ),
    ).filter((segment) => segment.type === "model_error");
    expect(errors.map((segment) => (segment as { error: string }).error)).toEqual([
      "3D model embed requires a path or a task",
      "3D model embeds show .glb or .gltf files",
      "Unknown 3D model task id",
    ]);
  });
});
