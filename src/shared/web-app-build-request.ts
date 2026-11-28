import type { WebPagePreview } from "./web-page-preview";

const FRAMEWORK_LABELS: Record<string, string> = { react: "React", vite: "Vite", next: "Next.js" };

/** A path quoted in a message: one line, no backticks, no invisible characters, capped. */
function quotedPath(projectPath: string): string {
  const clean = projectPath
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/`/g, "'")
    .trim()
    .slice(0, 200);
  return clean ? `\`${clean}\`` : "";
}

export function webAppFrameworkLabel(framework: WebPagePreview["framework"]): string {
  return FRAMEWORK_LABELS[framework ?? ""] ?? "web app";
}

/**
 * The follow-up the viewer sends when the person asks to build a project so it can be
 * previewed. The agent builds it with its own tools, under the session's usual approvals.
 */
export function buildWebAppBuildRequest(
  framework: WebPagePreview["framework"],
  projectPath: string,
): string {
  const label = webAppFrameworkLabel(framework);
  const where = quotedPath(projectPath) || "this workspace";
  return [
    `Build the ${label} project in ${where} so I can preview it in the app: install its dependencies if they are missing, then run its build script, so the built page lands in dist, build or out.`,
    "Don't change the source files for this.",
    framework === "next"
      ? "If the app can't be exported as static pages, tell me what is needed instead."
      : "If the build fails, tell me why.",
  ].join(" ");
}

/** Added to a click-to-edit request when the preview shows a built page, not a source file. */
export function builtPageEditNote(
  framework: WebPagePreview["framework"],
  projectPath: string,
): string {
  const quoted = quotedPath(projectPath);
  const where = quoted ? ` in ${quoted}` : "";
  return `The preview shows the built page of the ${webAppFrameworkLabel(framework)} project${where}: make the change in its source files, then rebuild it.`;
}
