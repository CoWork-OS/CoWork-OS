/**
 * Prompt text for the user's taste profile. Kept free of Electron and storage so it can be
 * tested on its own; `TasteManager` supplies the profile.
 */
import {
  TASTE_INTERESTS,
  TASTE_VIBES,
  hasTasteContent,
  tasteOptionLabel,
  type TasteProfile,
  type TasteReference,
} from "../../shared/taste";

/**
 * Bundled skills that make something people look at. When one of them is applied, the
 * fuller taste block rides along with the skill's own guidance.
 */
const TASTE_AWARE_SKILL_IDS = new Set([
  "frontend",
  "frontend-design",
  "taste-skill",
  "imagegen-frontend-web",
  "agentic-image-loop",
  "openai-image-gen",
  "motion-film",
  "motion-editor",
  "manim-video",
]);

const TASTE_AWARE_CATEGORIES = new Set(["design", "creative", "media"]);

export function isTasteAwareSkill(skill: { id?: string; category?: string }): boolean {
  if (skill.id && TASTE_AWARE_SKILL_IDS.has(skill.id)) return true;
  const category = skill.category?.trim().toLowerCase();
  return Boolean(category && TASTE_AWARE_CATEGORIES.has(category));
}

/** Collapse whitespace and drop characters that would break the prompt's structure. */
function inline(value: string | undefined, max: number): string {
  if (!value) return "";
  const flat = value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function describeReference(ref: TasteReference): string {
  const note = inline(ref.note, 200);
  const label = inline(ref.label, 80);
  const head =
    ref.kind === "url" && ref.url
      ? `${label && label !== ref.url ? `${label} — ` : ""}${inline(ref.url, 200)}`
      : `Image: ${label || "saved image"}`;
  return note ? `${head} (likes: ${note})` : head;
}

function pickLine(prefix: string, labels: string[]): string | null {
  return labels.length > 0 ? `- ${prefix}: ${labels.join(", ")}` : null;
}

/**
 * The taste block. `compact` goes into every task's system prompt; `full` is added when a
 * design skill is applied and says how to use the references.
 */
export function buildTastePrompt(
  profile: TasteProfile | null | undefined,
  mode: "compact" | "full",
): string {
  if (!profile || !profile.enabled || !hasTasteContent(profile)) return "";

  const lines: string[] = ["## The user's taste"];
  lines.push(
    mode === "compact"
      ? "When you make anything visual (interfaces, websites, slides, documents, images, charts, video), make it look like something this user would pick. The task's own instructions win where they differ."
      : "Design for this user's taste. Settle layout, type, color and motion so the result fits it; the brief wins where it says otherwise.",
  );

  const interestLine = pickLine(
    "Makes",
    profile.interests.map((id) => tasteOptionLabel(TASTE_INTERESTS, id)),
  );
  const vibeLine = pickLine(
    "Favorite looks",
    profile.vibes.map((id) => tasteOptionLabel(TASTE_VIBES, id).toLowerCase()),
  );
  if (interestLine) lines.push(interestLine);
  if (vibeLine) lines.push(vibeLine);

  const summary = inline(profile.summary, 1_500);
  if (summary) lines.push(`- In short: ${summary}`);

  if (profile.references.length > 0) {
    lines.push(
      mode === "compact"
        ? "- Saved references:"
        : "- Saved references (the summary above was written from them):",
    );
    for (const ref of profile.references) {
      lines.push(`  - ${describeReference(ref)}`);
    }
  }

  if (mode === "full") {
    lines.push(
      "Match the qualities of the references (density, type, palette, mood); never copy one outright. You may open a saved URL with the browser tools when seeing it would help.",
    );
  }
  lines.push("Don't mention this profile unless the user asks about it.");
  return lines.join("\n");
}
