/** What `input text` can type. It has no way to say other characters. */
const TYPEABLE = /^[\x20-\x7e]$/;
/** Longer text goes in several commands. A phone needs a few seconds to type this much. */
export const TYPED_AT_ONCE = 50;

/** One argument for the shell on the phone. Inside single quotes only a single quote is special. */
export const quotedForShell = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * The commands that type a text on Android, and the characters they leave out.
 *
 * Every command runs in the phone's own shell, so the text is always one quoted argument. `input`
 * itself reads "%s" as a space, so those two characters never go in the same command.
 */
export function androidTyping(text: string): { commands: string[]; skipped: string } {
  const commands: string[] = [];
  const skipped = new Set<string>();
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, index) => {
    if (index) commands.push("input keyevent 66");
    let typed = "";
    for (const character of line) {
      if (character === "\t") typed += " ";
      else if (TYPEABLE.test(character)) typed += character;
      else skipped.add(character);
    }
    for (const part of typed.split(/(?<=%)(?=s)/))
      for (let at = 0; at < part.length; at += TYPED_AT_ONCE)
        commands.push(`input text ${quotedForShell(part.slice(at, at + TYPED_AT_ONCE))}`);
  });
  return { commands, skipped: [...skipped].join("") };
}
