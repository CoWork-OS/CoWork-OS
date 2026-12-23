/**
 * Prompt text for a bot's reference examples. Free of Electron and storage so it can be
 * tested on its own; `BotExamplesStore` supplies the examples.
 */
import type { BotExample } from "../../shared/bot-examples";

/** Keep example text from closing its own tag and so leaving the example early. */
function fence(value: string): string {
  return value.replace(/<\/?\s*example\b/gi, (match) => match.replace("<", "&lt;"));
}

function attr(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/"/g, "'")
    .replace(/[<>]/g, "")
    .trim();
}

/** The examples block for a bot's tasks; empty when it has none. */
export function buildBotExamplesPrompt(examples: readonly BotExample[] | null | undefined): string {
  const usable = (examples ?? []).filter((example) => example.text.trim().length > 0);
  if (usable.length === 0) return "";
  const lines: string[] = [
    "EXAMPLES TO MATCH:",
    usable.length === 1
      ? "The user saved this as an example of the work you should produce."
      : `The user saved these ${usable.length} examples of the work you should produce.`,
    "Match their structure, length, tone, formatting and level of detail. They show how the work should look; never reuse their facts, names or figures in new work, and follow the task where it asks for something different.",
  ];
  usable.forEach((example, index) => {
    const title = attr(example.title);
    lines.push(`<example index="${index + 1}"${title ? ` title="${title}"` : ""}>`);
    lines.push(fence(example.text.trim()));
    lines.push("</example>");
    const note = example.note ? attr(example.note) : "";
    if (note) lines.push(`What to take from example ${index + 1}: ${note}`);
  });
  return lines.join("\n");
}
