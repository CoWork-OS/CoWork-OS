import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONALITY_CONFIG_V2 } from "../../../shared/types";
import { ConnectorEnvModal } from "../ConnectorEnvModal";
import { ConnectorSetupModal } from "../ConnectorSetupModal";
import { PersonalityInstructionsTab } from "../personality/PersonalityInstructionsTab";

function readComponentSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

function extractButtonOpeningTags(source: string, className: string): string[] {
  const tags: string[] = [];
  const startPattern = /<button\b/g;
  const classAttr = `className="${className}"`;
  let match: RegExpExecArray | null;
  while ((match = startPattern.exec(source)) !== null) {
    let i = match.index + match[0].length;
    let braceDepth = 0;
    let quote: string | null = null;
    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "{") {
        braceDepth++;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ">" && braceDepth === 0) {
        const tag = source.slice(match.index, i + 1);
        if (tag.includes(classAttr)) tags.push(tag);
        break;
      }
      i++;
    }
  }
  return tags;
}

describe("icon-only button accessible names", () => {
  it("labels expertise remove buttons with the expertise domain", () => {
    const html = renderToStaticMarkup(
      <PersonalityInstructionsTab
        config={{
          ...DEFAULT_PERSONALITY_CONFIG_V2,
          expertise: [{ id: "e1", domain: "TypeScript", level: "expert" }],
        }}
        onUpdate={() => {}}
        onSave={async () => {}}
        saving={false}
      />,
    );
    expect(html).toContain('aria-label="Remove TypeScript"');
  });

  it("labels the ConnectorEnvModal close button", () => {
    const html = renderToStaticMarkup(
      <ConnectorEnvModal
        serverId="srv-1"
        serverName="Linear"
        fields={[]}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(html).toMatch(/<button[^>]*class="mcp-modal-close"[^>]*aria-label="Close"[^>]*>/);
  });

  it("labels the ConnectorSetupModal close button", () => {
    const html = renderToStaticMarkup(
      <ConnectorSetupModal
        provider="jira"
        serverId="srv-2"
        serverName="Jira"
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(html).toMatch(/<button[^>]*class="mcp-modal-close"[^>]*aria-label="Close"[^>]*>/);
  });

  it("labels all close buttons in ConnectorsSettings", () => {
    const source = readComponentSource("../ConnectorsSettings.tsx");
    const buttons = extractButtonOpeningTags(source, "mcp-modal-close");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button).toMatch(/\baria-label="[^"]+"/);
    }
  });

  it("labels all close buttons in MCPSettings", () => {
    const source = readComponentSource("../MCPSettings.tsx");
    const buttons = extractButtonOpeningTags(source, "mcp-modal-close");
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button).toMatch(/\baria-label="[^"]+"/);
    }
  });

  it("labels the hide Cc/Bcc button in MailComposeFrame", () => {
    const source = readComponentSource("../MailComposeFrame.tsx");
    const buttons = extractButtonOpeningTags(source, "mail-compose-cc-toggle close");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toMatch(/\baria-label="[^"]+"/);
  });

  it.each([
    ["CustomizePanel", "cp-search-clear", "Clear search"],
    ["MentionInput", "btn-clear", "Clear selected agent"],
    ["QuickTaskFAB", "quick-task-submit", "Start task"],
  ])("labels the icon-only button in %s", (component, className, label) => {
    const source = readComponentSource(`../${component}.tsx`);
    const buttons = extractButtonOpeningTags(source, className);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain(`aria-label="${label}"`);
  });
});
