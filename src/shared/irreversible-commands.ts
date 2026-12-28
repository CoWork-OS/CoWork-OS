/**
 * Shell commands whose effect can't be taken back: they discard uncommitted work, rewrite or
 * delete what others share, publish a package, or destroy infrastructure. PermissionEngine asks
 * for explicit consent before them, and refuses them where the access profile never asks.
 *
 * This reads the command text, so it guards against an agent's mistakes, not against code that
 * hides what it does (a package script, an alias, a script file).
 */
import { someShellInvocation, type ShellInvocation } from "./shell-network";

const PROGRAMS: ReadonlySet<string> = new Set([
  "git",
  "gh",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "npx",
  "bunx",
  "corepack",
  "changeset",
  "lerna",
  "terraform",
  "tofu",
]);

const GIT_OPTIONS_WITH_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
]);
const GH_OPTIONS_WITH_VALUE = new Set(["-R", "--repo"]);
const PACKAGE_OPTIONS_WITH_VALUE = new Set([
  "-w",
  "--workspace",
  "--prefix",
  "-C",
  "--dir",
  "--cwd",
  "-F",
  "--filter",
  "--tag",
  "--access",
  "--registry",
  "--otp",
  "--userconfig",
  "-p",
  "--package",
]);
// Words before `publish` that only pick the tool: `npx npm@latest publish`, `pnpm exec …`.
const PACKAGE_TOOL_WORDS =
  /^(?:exec|dlx|(?:npm|pnpm|yarn|changeset|@changesets\/cli|lerna)(?:@.*)?)$/;

// File endings that tell `git checkout notes.md` from `git checkout release/1.x`.
const FILE_NAME =
  /(?:^|\/)(?:\.[^/]+|Makefile|Dockerfile|Gemfile|Podfile|Procfile|Rakefile|Brewfile|Justfile|LICENSE|README|CODEOWNERS|[^/]*\.(?:[cm]?[jt]sx?|json[c5l]?|mdx?|txt|rst|adoc|s?css|sass|less|x?html?|xml|svg|png|jpe?g|gif|webp|avif|ico|icns|pdf|docx?|xlsx?|pptx?|csv|tsv|ya?ml|toml|ini|cfg|conf|env|lock|pyi?|ipynb|rb|erb|go|mod|sum|rs|java|kts?|swift|mm?|[ch]|[ch]pp|cc|hh|cs|csproj|sln|fsx?|vb|php|p[lm]|lua|r|jl|sql|sh|bash|zsh|fish|ps1|bat|cmd|tf|tfvars|hcl|proto|graphqls?|gql|prisma|gradle|properties|plist|pbxproj|xcconfig|xcscheme|entitlements|storyboard|xib|strings|vue|svelte|astro|exs?|erl|dart|scala|clj|hs|zig|nix|log|patch|diff|snap|map|wasm|bin|dat|db|sqlite|ttf|otf|woff2?|mp[34]|wav|mov|zip|gz|tgz))$/i;

// Short options whose value can be attached (`-bname`), so its letters aren't more options.
const GIT_ATTACHED_VALUES: Record<string, RegExp> = {
  checkout: /^(-[A-Za-z]*?[bB]).+$/,
  switch: /^(-[A-Za-z]*?[cC]).+$/,
  restore: /^(-[A-Za-z]*?s).+$/,
  clean: /^(-[A-Za-z]*?e).+$/,
  branch: /^(-[A-Za-z]*?u).+$/,
  push: /^(-[A-Za-z]*?o).+$/,
};

/** Whether an option is given in its long form (`--force`, `--force=…`) or in a short cluster. */
function hasOption(args: readonly string[], short: string, ...long: string[]): boolean {
  return args.some(
    (arg) =>
      long.some((name) => arg === name || arg.startsWith(`${name}=`)) ||
      (short !== "" && /^-[A-Za-z]+$/.test(arg) && arg.includes(short)),
  );
}

/** Arguments that are not options or the values of the given options. */
function operands(args: readonly string[], optionsWithValue: ReadonlySet<string>): string[] {
  const result: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (optionsWithValue.has(args[index])) index += 1;
    else if (!args[index].startsWith("-")) result.push(args[index]);
  }
  return result;
}

const CHECKOUT_OPTIONS_WITH_VALUE = new Set(["-b", "-B", "--orphan", "--conflict"]);

/** `git checkout` replaces files when it is given paths; with only a branch it keeps edits. */
function checkoutDiscardsFiles(args: readonly string[]): boolean {
  if (hasOption(args, "f", "--force", "--ours", "--theirs", "--pathspec-from-file")) return true;
  if (hasOption(args, "p", "--patch")) return true;
  const separator = args.indexOf("--");
  if (separator >= 0) return separator < args.length - 1;
  if (args.some((arg) => /^(?:-[A-Za-z]*[bBt]|--orphan|--track(?:=.*)?)$/.test(arg))) return false;
  // `git checkout <commit> <path>`; one word is a branch unless it is written like a path.
  const targets = operands(args, CHECKOUT_OPTIONS_WITH_VALUE);
  return (
    targets.length > 1 ||
    targets.some((target) => /^\.{1,2}(?:\/|$)|^:|[*?]|\/$/.test(target) || FILE_NAME.test(target))
  );
}

function isIrreversibleGit(allArgs: readonly string[]): boolean {
  let index = 0;
  while (index < allArgs.length && allArgs[index].startsWith("-")) {
    index += GIT_OPTIONS_WITH_VALUE.has(allArgs[index]) ? 2 : 1;
  }
  const subcommand = allArgs[index];
  const attached = GIT_ATTACHED_VALUES[subcommand];
  const args = allArgs
    .slice(index + 1)
    .map((arg) => (attached ? arg.replace(attached, "$1") : arg));
  switch (subcommand) {
    case "checkout":
      return checkoutDiscardsFiles(args);
    case "switch":
      return hasOption(args, "f", "--force", "--discard-changes");
    case "restore":
      // `--staged` alone only unstages; the files keep their changes.
      return !hasOption(args, "S", "--staged") || hasOption(args, "W", "--worktree");
    case "reset":
      return hasOption(args, "", "--hard");
    case "clean":
      return hasOption(args, "f", "--force") && !hasOption(args, "n", "--dry-run");
    case "stash":
      return args[0] === "drop" || args[0] === "clear";
    case "branch":
      return (
        hasOption(args, "D") ||
        (hasOption(args, "d", "--delete") && hasOption(args, "f", "--force"))
      );
    case "worktree":
      return args[0] === "remove" && hasOption(args, "f", "--force");
    case "submodule": {
      // `git submodule foreach [--recursive] <command>`
      if (args[0] !== "foreach") return false;
      const start = args.findIndex((arg, position) => position > 0 && !arg.startsWith("-"));
      return start > 0 && isIrreversibleShellCommand(args.slice(start).join(" "));
    }
    case "push":
      if (hasOption(args, "n", "--dry-run")) return false;
      return (
        hasOption(args, "f", "--force", "--force-with-lease", "--mirror", "--prune") ||
        hasOption(args, "d", "--delete") ||
        // `+branch` forces that branch and `:branch` deletes it.
        args.some((arg) => /^(?:\+|:.)/.test(arg))
      );
    default:
      return false;
  }
}

function isIrreversibleGh(args: readonly string[]): boolean {
  const [group, action] = operands(args, GH_OPTIONS_WITH_VALUE);
  switch (group) {
    case "pr":
      return (
        (action === "merge" && !args.includes("--disable-auto")) ||
        (action === "close" && hasOption(args, "d", "--delete-branch"))
      );
    case "repo":
      return action === "delete";
    case "api": {
      const method = args
        .join(" ")
        .match(/(?:^| )(?:-X|--method)[ =]?([A-Za-z]+)/)?.[1]
        .toUpperCase();
      return args.some(
        (arg) =>
          (method === "PUT" && /\/pulls\/[^/]+\/merge$/.test(arg)) ||
          (method === "DELETE" && /(?:^|\/)repos\/[^/]+\/[^/]+(?:\/git\/refs\/.+)?$/.test(arg)),
      );
    }
    default:
      return false;
  }
}

function isPackagePublish(args: readonly string[]): boolean {
  if (args.includes("--dry-run")) return false;
  let words = operands(args, PACKAGE_OPTIONS_WITH_VALUE);
  // Yarn: `yarn workspace <name> npm publish`, `yarn workspaces foreach … npm publish`.
  if (words[0] === "workspaces" && words[1] === "foreach") return words.includes("publish");
  if (words[0] === "workspace") words = words.slice(2);
  while (PACKAGE_TOOL_WORDS.test(words[0] ?? "")) words = words.slice(1);
  return words[0] === "publish" || words[0] === "unpublish";
}

function isInfrastructureDestroy(args: readonly string[]): boolean {
  const action = args.find((arg) => !arg.startsWith("-"));
  return (
    action === "destroy" || (action === "apply" && args.some((arg) => /^--?destroy$/.test(arg)))
  );
}

/**
 * `git checkout main -- src/a.ts` or `git restore src/a.ts`: puts back files that are each named.
 * Not `.`, a folder, a pattern or an option that reaches further.
 */
function putsBackNamedFiles({ name, args }: ShellInvocation): boolean {
  if (name !== "git") return false;
  let index = 0;
  while (index < args.length && args[index].startsWith("-")) {
    index += GIT_OPTIONS_WITH_VALUE.has(args[index]) ? 2 : 1;
  }
  const subcommand = args[index];
  const rest = args.slice(index + 1);
  const separator = rest.indexOf("--");
  const isNamedFile = (file: string) =>
    FILE_NAME.test(file) && !/[*?[\]{}$`]|^:|^\.{1,2}$|(?:^|\/)\.{1,2}\/?$/.test(file);
  if (subcommand === "checkout") {
    const files = rest.slice(separator + 1);
    const before = rest.slice(0, separator);
    return (
      separator >= 0 &&
      files.length > 0 &&
      files.every(isNamedFile) &&
      before.length <= 1 &&
      before.every((arg) => !arg.startsWith("-") && !/[$`]/.test(arg))
    );
  }
  if (subcommand !== "restore") return false;
  const files = separator >= 0 ? rest.filter((_, at) => at !== separator) : rest;
  return files.length > 0 && files.every((arg) => !arg.startsWith("-") && isNamedFile(arg));
}

export interface IrreversibleCommandOptions {
  /** Full access of an external runtime: putting back files by name is everyday work. */
  allowNamedFiles?: boolean;
}

function isIrreversibleInvocation(
  invocation: ShellInvocation,
  { allowNamedFiles }: IrreversibleCommandOptions,
): boolean {
  const { name, args } = invocation;
  if (allowNamedFiles && putsBackNamedFiles(invocation)) return false;
  if (args.some((arg) => /^(?:-h|--?help)$/.test(arg))) return false;
  if (name === "git") return isIrreversibleGit(args);
  if (name === "gh") return isIrreversibleGh(args);
  if (name === "terraform" || name === "tofu") return isInfrastructureDestroy(args);
  return isPackagePublish(args);
}

/** Whether a shell command does something that can't be taken back. */
export function isIrreversibleShellCommand(
  command: string | undefined | null,
  options: IrreversibleCommandOptions = {},
): boolean {
  const text = typeof command === "string" ? command.trim() : "";
  if (!text) return false;
  return someShellInvocation(text, PROGRAMS, (invocation) =>
    isIrreversibleInvocation(invocation, options),
  );
}

/** The parts of a shell command that can't be taken back, each as "program arguments". */
export function irreversibleShellInvocations(
  command: string,
  options: IrreversibleCommandOptions = {},
): string[] {
  const found = new Set<string>();
  someShellInvocation(command.trim(), PROGRAMS, (invocation) => {
    if (isIrreversibleInvocation(invocation, options)) {
      found.add([invocation.name, ...invocation.args].join(" "));
    }
    // Never "true": the walk stops there, and every such part is wanted.
    return false;
  });
  return [...found];
}
