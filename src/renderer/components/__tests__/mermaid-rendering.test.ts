import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import mermaid from "mermaid";

/** One small chart per diagram type, keyed by the type Mermaid reports for it. */
const DIAGRAMS: Record<string, string> = {
  agentflow: 'agentflow TB\n  a["Plan"] --> b["Build"]',
  architecture:
    "architecture-beta\n  service a(server)[Client]\n  service b(database)[Store]\n  a:R --> L:b",
  block: "block\n  columns 2\n  a b\n  c d",
  c4: 'C4Context\n  Person(user, "User")\n  System(app, "App")\n  Rel(user, app, "Uses")',
  classDiagram: "classDiagram\n  Animal <|-- Duck\n  Animal : +int age",
  cynefin: "cynefin-beta\n  title Framework\n  complex\n  clear",
  er: "erDiagram\n  CUSTOMER ||--o{ ORDER : places",
  eventmodeling: "eventmodeling\n\ntf 01 ui CartUI\ntf 02 cmd AddItem\ntf 03 evt ItemAdded",
  "flowchart-v2": "flowchart TD\n  A[Start] --> B{Choice}\n  B -->|Yes| C[Done]",
  gantt: "gantt\n  dateFormat YYYY-MM-DD\n  section Work\n  Design :a1, 2026-01-01, 3d",
  gitGraph: "gitGraph\n  commit\n  branch work\n  commit\n  checkout main\n  merge work",
  ishikawa: "ishikawa-beta\n    Late\n    Process\n        No owner",
  journey: "journey\n  title Day\n  section Morning\n    Make tea: 5: Me",
  kanban: "kanban\n  todo[To do]\n    t1[Write test]",
  mindmap: "mindmap\n  Root\n    A[One]\n    B(Two)",
  packet: 'packet-beta\n0-15: "Header"\n16-31: "Payload"',
  pie: 'pie title Pets\n  "Dogs" : 3\n  "Cats" : 1',
  quadrantChart: "quadrantChart\n  x-axis Low --> High\n  quadrant-1 Plan\n  Item: [0.3, 0.6]",
  radar: 'radar-beta\n  axis a["A"], b["B"], c["C"]\n  curve x["X"]{1, 2, 3}',
  railroad: 'railroad-beta\nword = zeroOrMore(terminal("a")) ;',
  railroadAbnf: 'railroad-abnf-beta\nphone = [ "+" code ] number ;',
  railroadEbnf: 'railroad-ebnf-beta\ngreeting = "Hello" " " "World" ;',
  railroadPeg: 'railroad-peg-beta\nLetter <- "a" / "b" ;',
  requirement: 'requirementDiagram\n\nrequirement r1 {\n  id: 1\n  text: "Works"\n  risk: high\n}',
  sankey: "sankey\n\nCoal,Power,10\nPower,Homes,6",
  sequence: "sequenceDiagram\n  Alice->>Bob: Hello\n  Note right of Bob: Text",
  stateDiagram: "stateDiagram-v2\n  [*] --> Open\n  Open --> [*]",
  swimlane: "swimlane-beta\n  subgraph Sales\n    lead[Qualify]\n    quote[Quote]\n  end",
  timeline: "timeline\n  title History\n  2002 : LinkedIn\n  2004 : Facebook",
  treeView: 'treeView-beta\n    "packages"\n        "app"',
  treemap: 'treemap-beta\n"Category"\n    "Item 1": 10\n    "Item 2": 20',
  usecase: "usecase-beta\nactor User\nLogin\nUser --> Login",
  venn: 'venn-beta\n  set A["Alpha"]\n  set B["Beta"]\n  union A,B["AB"]',
  wardley: "wardley-beta\ntitle Map\ncomponent Tea [0.6, 0.5]",
  xychart: "xychart\n  x-axis [Q1, Q2]\n  y-axis 0 --> 10\n  bar [3, 7]",
  zenuml: "zenuml\n    new A1",
};

const UNSAFE_SVG = /<(script|foreignObject|iframe|object|embed)\b|\son\w+=|javascript:|file:/i;

function page(theme: "light" | "dark") {
  const touched = () => {
    throw new Error("Rendering must not touch the page");
  };
  vi.stubGlobal("document", {
    body: { appendChild: touched },
    createElement: touched,
    documentElement: {
      classList: { contains: (name: string) => name === "theme-light" && theme === "light" },
    },
  });
}

async function render(chart: string) {
  const { renderMermaidChart } = await import("../markdown-components");
  return renderMermaidChart(mermaid, "mermaid-test", chart);
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  page("dark");
});
afterEach(() => vi.unstubAllGlobals());

describe("Mermaid rendering", () => {
  it.each(Object.entries(DIAGRAMS))("draws a %s chart", async (type, chart) => {
    const { svg, diagramType } = await render(chart);
    expect(diagramType).toBe(type);
    expect(svg).toMatch(/^<svg[\s>]/);
    expect(svg).not.toMatch(UNSAFE_SVG);
  });

  it("rejects an invalid chart, then draws the next one", async () => {
    await expect(render("flowchart TD\nA -->")).rejects.toThrow();
    await expect(render("not a diagram")).rejects.toThrow();
    await expect(render("flowchart TD\nA --> B")).resolves.toMatchObject({
      diagramType: "flowchart-v2",
    });
  });

  it("uses the colours of the app theme, whatever theme the chart names", async () => {
    const chart = '%%{init: {"theme": "forest"}}%%\nflowchart LR\n  A --> B';
    const dark = await render(chart);
    expect(dark.svg).toContain("#363754");

    vi.resetModules();
    page("light");
    const light = await render(chart);
    expect(light.svg).toContain("#fff4dd");
    expect(light.svg).not.toContain("#363754");
  });

  it("keeps a chart's own colours", async () => {
    const { svg } = await render("flowchart LR\n  A --> B\n  style A fill:#ff8800,color:#112233");
    expect(svg).toContain("#ff8800");
    expect(svg).toContain("#112233");
  });
});

describe("untrusted diagram text", () => {
  it.each([
    ["a script", 'flowchart LR\n  A["<script>alert(1)</script>"] --> B'],
    ["an event handler", 'flowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B'],
    ["a frame", "flowchart LR\n  A[\"<iframe src='https://example.com'></iframe>\"] --> B"],
    ["a script link", 'flowchart LR\n  A --> B\n  click A href "javascript:alert(1)"'],
    ["a callback", "flowchart LR\n  A --> B\n  click A call alert(1)"],
    [
      "a link menu",
      "sequenceDiagram\n  participant A\n  link A: Go @ javascript:alert(1)\n  A->>A: hi",
    ],
  ])("draws %s as plain text", async (_name, chart) => {
    const { svg } = await render(chart);
    // Escaped markup is text, not an element.
    expect(svg.replace(/>[^<]*</g, "><")).not.toMatch(UNSAFE_SVG);
  });

  it("keeps web links only", async () => {
    const { svg } = await render(
      [
        "flowchart LR",
        "  A --> B --> C --> D",
        '  click A href "https://example.com/docs"',
        '  click B href "file:///etc/passwd"',
        '  click C href "smb://example.com/share"',
        '  click D href "data:text/html,<script>alert(1)</script>"',
      ].join("\n"),
    );
    expect([...svg.matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual([
      "https://example.com/docs",
    ]);
  });

  it("can't loosen the security level, link schemes or page styles", async () => {
    const { svg, warnings } = await render(
      [
        "---",
        "config:",
        "  securityLevel: loose",
        "  htmlLabels: true",
        '  themeCSS: "* { background: url(https://example.com/leak) }"',
        '  linkSchemes: ["javascript", "file"]',
        "---",
        "flowchart LR",
        "  A[\"<b onclick='alert(1)'>x</b>\"] --> B",
        '  click B href "file:///etc/passwd"',
      ].join("\n"),
    );
    expect(svg.replace(/>[^<]*</g, "><")).not.toMatch(UNSAFE_SVG);
    expect(svg).not.toContain("example.com");
    expect(warnings.map((warning) => warning.code)).toContain("CONFIG_SECURE_KEY");
  });
});
