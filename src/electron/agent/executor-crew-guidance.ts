/**
 * For the plan of an agent in a Studio crew. A plan is written before any file is read, so names
 * that only the project's files hold, such as the shots and reports a crew file asks for, would be
 * invented in it, and later steps follow the plan instead of the file.
 */
export function buildCrewPlanningGuidance(): string {
  return [
    "CREW SEAT PLANNING (you are one of several agents in a Studio project):",
    "- You have not read the project's files or your crew messages yet. First step: read the project instructions and every file the request names, the Studio status and your inbox.",
    "- Until then, take the names of shots, work items, files and reports only from the request or the notes above. Where they don't give one, write \"as the project files say\" and omit that step's outputs field. Never invent a name.",
    "- If the files ask for something else than this plan, they win: revise the remaining steps.",
    "- Last step, after any verification: read the inbox once more, answer every question an agent asked you, and send your result to whoever goes on with it.",
  ].join("\n");
}
