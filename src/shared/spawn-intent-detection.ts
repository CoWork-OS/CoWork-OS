/** A suggestion for the composer or a count hint after the user has selected Collab.
 * Text alone never authorizes a team. Ignore quoted examples and questions.
 */
function spawnRequest(text: string): RegExpMatchArray | null {
  if (typeof text !== "string" || /[?？]/u.test(text)) return null;
  return text.trim().match(/^(?:please[ \t]+)?spawn[ \t]+(?:(\d+)[ \t]+)?(?:sub[ -]?)?agents?\b/i);
}

export function isSpawnSubagentsPrompt(text: string): boolean {
  return spawnRequest(text) !== null;
}

export function parseSpawnAgentCount(text: string): number | null {
  const count = Number(spawnRequest(text)?.[1]);
  return Number.isInteger(count) && count >= 1 && count <= 10 ? count : null;
}
