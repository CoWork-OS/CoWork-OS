import * as fs from "fs";
import * as path from "path";
import type { CustomSkill } from "../../../shared/types";
import { type CustomSkillLoader, skillIdFromName } from "../custom-skill-loader";
import type { SkillProposalDraftSkill } from "./SkillProposalService";

/**
 * How a skill proposal becomes a skill file. The skill_proposal tool's approve action and the
 * Save button on a draft's card both go through here, so they refuse the same drafts and write
 * the same file. The caller checks filesystem access for `plan.path` between planning and
 * writing, and only after the person said yes.
 */

export type SkillSaveLoader = Pick<
  CustomSkillLoader,
  "getSkill" | "updateSkill" | "createWorkspaceSkill"
>;

export interface SkillSavePlan {
  skillId: string;
  path: string;
  /** The skill this save replaces, or null for a new one. */
  existing: CustomSkill | null;
}

export type SkillSaveRefusal =
  | { reason: "placeholders"; issues: string[] }
  | { reason: "bundled"; skillId: string };

/** `{{name}}` placeholders in the prompt that no parameter defines. */
export function skillPlaceholderIssues(
  prompt: string,
  parameters?: Array<{ name?: unknown } | null | undefined>,
): string[] {
  const defined = new Set(
    (Array.isArray(parameters) ? parameters : [])
      .map((parameter) => String(parameter?.name || "").trim())
      .filter(Boolean),
  );
  const used = new Set(
    [...String(prompt || "").matchAll(/{{\s*([a-zA-Z0-9_]+)\s*}}/g)].map((match) => match[1]),
  );
  return [...used]
    .filter((name) => !defined.has(name))
    .map((name) => `Missing parameter definition for placeholder {{${name}}}`);
}

/**
 * Where a draft would be saved, or why it cannot be.
 *
 * - `replace: true` (the tool, whose approval request names the skill it replaces) keeps the
 *   draft's id and updates a skill of the person's own that has it. A bundled skill is refused.
 * - `replace: false` (the card) never touches an existing skill: a taken id gets a number.
 */
export function planSkillSave(
  loader: SkillSaveLoader,
  workspacePath: string,
  draft: SkillProposalDraftSkill,
  options: { replace: boolean },
): { plan: SkillSavePlan } | { refused: SkillSaveRefusal } {
  const issues = skillPlaceholderIssues(draft.prompt, draft.parameters);
  if (issues.length > 0) return { refused: { reason: "placeholders", issues } };

  const directory = path.join(workspacePath, "skills");
  const fileFor = (id: string) => path.join(directory, `${id}.json`);
  if (options.replace) {
    const existing = loader.getSkill(draft.id) ?? null;
    if (existing?.source === "bundled") {
      return { refused: { reason: "bundled", skillId: existing.id } };
    }
    return {
      plan: { skillId: draft.id, path: existing?.filePath || fileFor(draft.id), existing },
    };
  }

  const base = draft.id || skillIdFromName(draft.name);
  const taken = (id: string) => Boolean(loader.getSkill(id)) || fs.existsSync(fileFor(id));
  let id = base;
  for (let n = 2; taken(id); n += 1) id = `${base}-${n}`;
  return { plan: { skillId: id, path: fileFor(id), existing: null } };
}

/** Writes the planned skill. A new one fails when its file appeared since it was planned. */
export async function writePlannedSkill(
  loader: SkillSaveLoader,
  plan: SkillSavePlan,
  draft: SkillProposalDraftSkill,
): Promise<CustomSkill | null> {
  const content = {
    name: draft.name,
    description: draft.description,
    prompt: draft.prompt,
    parameters: draft.parameters,
  };
  if (plan.existing) {
    return loader.updateSkill(plan.existing.id, {
      ...content,
      icon: draft.icon,
      category: draft.category,
      enabled: draft.enabled,
    });
  }
  return loader.createWorkspaceSkill(
    {
      ...content,
      id: plan.skillId,
      icon: draft.icon || "",
      category: draft.category || "Custom",
      enabled: draft.enabled !== false,
    },
    { exclusive: true },
  );
}
