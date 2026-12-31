/**
 * A handoff reads only regular tracked blobs named by the owner at the recorded base.
 * GitService supplies execRead with hooks, filters, replacement objects and transports disabled.
 */
export async function inspectHandoffGit(
  read: (args: string[]) => Promise<string>,
  folder: string,
  base: string,
  files: string[],
  destination: boolean,
) {
  if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(base)) throw new Error("Missing Git base commit.");
  const list = (value: string) => value.split("\0").filter(Boolean);
  const identity = async () => {
    const [root, head, branch, linked] = await Promise.all([
      read(["rev-parse", "--show-toplevel"]),
      read(["rev-parse", "--verify", "HEAD^{commit}"]),
      read(["symbolic-ref", "--short", "HEAD"]),
      read(["worktree", "list", "--porcelain", "-z"]),
    ]);
    const [primary, ...others] = linked.split("\0\0");
    const registered = others.find((record) => record.startsWith("worktree " + folder + "\0"));
    const records = list(registered ?? "");
    if (
      root.trimEnd() !== folder ||
      !records.includes("HEAD " + head.trim()) ||
      !records.includes("branch refs/heads/" + branch.trim()) ||
      records.some((item) => /^(locked|prunable)\b/.test(item))
    ) {
      throw new Error("Choose a separate, active linked Git worktree for this handoff.");
    }
    return { head: head.trim(), branch: branch.trim(), primary: list(primary)[0]?.slice(9) };
  };
  const state = await identity();
  if (destination && state.head !== base)
    throw new Error("The destination must be at the exact base commit " + base + ".");
  if (!destination && state.head !== base) {
    await read(["merge-base", "--is-ancestor", base, state.head]).catch(() => {
      throw new Error("The task branch no longer descends from the recorded base.");
    });
  }
  const specs = files.map((file) => ":(top,literal)" + file);
  const [baseTree, headTree, index, excluded] = await Promise.all([
    read(["ls-tree", "-z", "-l", base, "--", ...specs]),
    read(["ls-tree", "-z", "-l", state.head, "--", ...specs]),
    read(["ls-files", "-v", "--stage", "-z", "--", ...specs]),
    read(["ls-files", "--cached", "--ignored", "--exclude-standard", "-z", "--", ...specs]),
  ]);
  if (excluded) throw new Error("Ignored files cannot be included in a handoff.");
  const eligible = (tree: string, file: string) =>
    list(tree)
      .find((entry) => entry.endsWith("\t" + file))
      ?.match(/^100644 blob ([0-9a-f]{40}(?:[0-9a-f]{24})?)\s+(\d+)\t/);
  const blobs = new Map<string, string>();
  for (const file of files) {
    const match = eligible(baseTree, file);
    const tracked = list(index).find((entry) => entry.endsWith("\t" + file));
    if (
      !match ||
      !eligible(headTree, file) ||
      !tracked?.match(/^H 100644 [0-9a-f]+ 0\t/) ||
      Number(match[2]) > 65536
    ) {
      throw new Error(
        "Select regular tracked text files present at the base and HEAD, up to 64 KiB each.",
      );
    }
    const data = await read(["cat-file", "blob", match[1]]);
    if (Buffer.byteLength(data) !== Number(match[2]) || data.includes("\ufffd"))
      throw new Error("Only UTF-8 text files can be reviewed.");
    blobs.set(file, data);
  }
  if (destination) {
    // A submodule has independent history, permissions and status helpers. Do not descend into it.
    const staged = await read(["ls-files", "--stage", "-z"]);
    if (list(staged).some((entry) => entry.startsWith("160000 ")))
      throw new Error("Choose a destination without Git submodules.");
    const status = await read([
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
      "--ignore-submodules=all",
      "-z",
    ]);
    if (status)
      throw new Error("The destination has local changes. Choose a clean linked worktree.");
  }
  const check = await identity();
  if (check.head !== state.head || check.branch !== state.branch || check.primary !== state.primary)
    throw new Error("The checkout changed during review. Try again.");
  return { ...state, blobs };
}
