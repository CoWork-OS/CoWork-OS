/** Git can C-quote paths, including UTF-8 bytes as octal escapes. Only look at
 * the header. Lines in a hunk can themselves look like filenames. */
export function patchPath(entry: string): string | undefined {
  const header = entry.split(/^@@ |^GIT binary patch$/m, 1)[0];
  const next = /^\+\+\+ (.+)$/m.exec(header)?.[1];
  const raw = (next && next !== "/dev/null" ? next : /^--- (.+)$/m.exec(header)?.[1])?.replace(
    /\t$/,
    "",
  );
  if (!raw) return;
  let name = raw;
  if (raw.startsWith('"')) {
    try {
      const normalized = raw.replace(/\\\\|\\a|\\v|(?:\\[0-7]{3})+/g, (part) => {
        if (part === "\\\\") return part;
        if (part === "\\a") return "\\u0007";
        if (part === "\\v") return "\\u000b";
        const bytes = Uint8Array.from(part.split("\\").slice(1), (value) => parseInt(value, 8));
        return JSON.stringify(new TextDecoder("utf-8", { fatal: true }).decode(bytes)).slice(1, -1);
      });
      name = JSON.parse(normalized);
    } catch {
      return;
    }
  }
  return typeof name === "string" && /^[ab]\//.test(name) ? name.slice(2) : undefined;
}

export function splitPatch(text: string) {
  return text
    .split(/(?=^diff --git |^New file · )/m)
    .filter((part) => part.trim())
    .map((part) => {
      const title =
        patchPath(part) ??
        /^New file · (.*)$/m.exec(part)?.[1] ??
        part.split("\n")[0].replace(/^diff --git /, "");
      const binary = /^GIT binary patch$|^Binary files |^Binary file$/m.test(part);
      const content = binary
        ? "Binary file · Open in your editor for review."
        : part
            .replace(/^(?:diff --git |New file · ).*\n/, "")
            .replace(/^index .*\n/m, "")
            .replace(/^--- .*\n\+\+\+ .*\n/m, "");
      return { title, content, binary };
    });
}

/** Every line of a patch, with its number in the old and in the new version of the file. */
export function changedLines(text: string) {
  let left = 0;
  let right = 0;
  return text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => {
      const location = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (location) {
        left = Number(location[1]);
        right = Number(location[2]);
        return { line, tone: "hunk", before: "", after: "" };
      }
      if (line.startsWith("diff --git")) {
        left = 0;
        right = 0;
      }
      const inside = left || right;
      return {
        line,
        tone: !inside
          ? "info"
          : line.startsWith("+")
            ? "add"
            : line.startsWith("-")
              ? "delete"
              : "",
        before: inside && /^[ -]/.test(line) ? String(left++) : "",
        after: inside && /^[ +]/.test(line) ? String(right++) : "",
      };
    });
}
