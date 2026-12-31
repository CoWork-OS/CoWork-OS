/**
 * Project folders that hold several Git repositories, such as `shop/` with `shop-web/` and
 * `shop-api/` (docs/worktrees.md). Shared by the main process and the renderer.
 */

/** More than this is a folder of projects, not one project. */
export const MAX_PROJECT_REPOSITORIES = 10;
/** How far below the project folder a repository is looked for: `shop-api` and `services/api`. */
export const PROJECT_REPOSITORY_DEPTH = 2;

/** A repository's folder in the project: a clean relative path with "/", never hidden folders. */
export function isRepositoryPath(value: string): boolean {
  if (!value || value.length > 400 || /[\\\p{Cc}\p{Cf}]/u.test(value)) return false;
  const parts = value.split("/");
  return (
    parts.length <= PROJECT_REPOSITORY_DEPTH &&
    parts.every((part) => part.length > 0 && !part.startsWith(".") && part === part.trim())
  );
}

/** "a", "a and b", "a, b and c". */
export function joinNames(names: readonly string[]): string {
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`
    : (names[0] ?? "");
}

/** The repositories by name while that stays short: "shop-api and shop-web", "4 repositories". */
export function describeRepositories(names: readonly string[]): string {
  return names.length > 2 ? `${names.length} repositories` : joinNames(names);
}

/** Splits a project path into its repository and the path inside it. */
export function splitRepositoryPath(
  file: string,
  repositories: readonly string[],
): { repository: string; path: string } | undefined {
  // The longest match, should one repository's folder ever start with another's name.
  const repository = repositories
    .filter((name) => file === name || file.startsWith(`${name}/`))
    .sort((a, b) => b.length - a.length)[0];
  return repository === undefined
    ? undefined
    : { repository, path: file.slice(repository.length + 1) };
}

/** Identifies one row of a review: a session, or one repository of a session in several. */
export function reviewRowId(row: { taskId: string; repository?: string }): string {
  return row.repository ? `${row.taskId}:${row.repository}` : row.taskId;
}

/** The session of such a row. */
export function reviewRowTask(id: string): string {
  return id.split(":", 1)[0];
}

type Start = { path: string; branch: string; commit: string };

/** Whether a new session would still start exactly where the person was shown. */
export function sameStarts(a: readonly Start[] | undefined, b: readonly Start[] | undefined) {
  const key = (starts: readonly Start[] | undefined) =>
    JSON.stringify(starts?.map(({ path, branch, commit }) => [path, branch, commit]));
  return key(a) === key(b);
}

/** Why a project folder of several repositories offers no comparison. */
export const COMPARE_ONE_REPOSITORY = "Works in one repository at a time";
