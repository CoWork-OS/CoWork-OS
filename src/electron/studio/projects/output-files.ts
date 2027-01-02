import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import path from "node:path";
import { STUDIO_LIMITS, type StudioProject } from "../../../shared/studio";
import type { ProjectPort, StudioToolLimits } from "../contracts";
import { copyableName, mayHoldKeys, portable, sameFileVersion } from "../machines/remote-files";

export const TEXT_OUTPUT_EXTENSIONS =
  "md markdown txt csv tsv json jsonl tex bib rst org log xml yaml yml toml sql r py ipynb js ts html css".split(
    " ",
  );
export const OUTPUT_EXTENSIONS = [
  ...TEXT_OUTPUT_EXTENSIONS,
  ..."pdf docx odt epub xlsx ods pptx parquet feather png jpg jpeg webp".split(" "),
  ..."mp3 wav m4a flac ogg aac".split(" "),
];
const PREVIEW_BYTES = 48 * 1024;
const extension = (name: string) => path.posix.extname(name).slice(1).toLowerCase();

/** The name as it is stored: one spelling, however macOS or an agent wrote its letters. */
export function outputPath(given: string) {
  const name = portable(given.trim().replace(/^(?:\.\/)+/, ""));
  if (
    !name ||
    name.length > STUDIO_LIMITS.path ||
    /[\\:\p{Cc}]/u.test(name) ||
    copyableName(name) !== name ||
    name.split("/").some((part) => !part || part.startsWith(".") || mayHoldKeys(part)) ||
    !OUTPUT_EXTENSIONS.includes(extension(name))
  )
    throw new Error(
      "Choose a project document, data file, source file, image or sound file. Hidden and private files cannot be submitted.",
    );
  return name;
}

/** Read one bounded, regular file. A stored decision always refers to this digest. Previews
 * are plain text rendered by React, never executable HTML, notebooks or office documents. */
export async function inspectOutput(
  paths: Pick<ProjectPort, "projectPath" | "pathInProject">,
  project: StudioProject,
  given: string,
  options: { preview?: boolean; limits?: StudioToolLimits } = {},
) {
  const name = outputPath(given);
  const root = await paths.projectPath(project);
  const absolute = await paths.pathInProject(project, name);
  if (
    portable(path.resolve(root, name)) !== portable(absolute) ||
    (options.limits && !options.limits.mayUse(absolute, "read"))
  )
    throw new Error("Choose an accessible file in the project folder without symbolic links.");
  const file = await open(
    absolute,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = await file.stat({ bigint: true });
    if (!stat.isFile() || !stat.size || stat.size > STUDIO_LIMITS.outputBytes)
      throw new Error("Choose a nonempty file of at most 64 MiB.");
    const hash = createHash("sha256");
    const size = Number(stat.size);
    const buffer = Buffer.alloc(Math.min(size, 128 * 1024));
    const preview =
      options.preview && TEXT_OUTPUT_EXTENSIONS.includes(extension(name))
        ? Buffer.alloc(Math.min(size, PREVIEW_BYTES))
        : undefined;
    let bytes = 0;
    while (bytes < size) {
      const { bytesRead } = await file.read(
        buffer,
        0,
        Math.min(size - bytes, buffer.length),
        bytes,
      );
      if (!bytesRead) break;
      if (preview && bytes < preview.length)
        buffer.copy(preview, bytes, 0, Math.min(bytesRead, preview.length - bytes));
      hash.update(buffer.subarray(0, bytesRead));
      bytes += bytesRead;
    }
    const after = await lstat(absolute, { bigint: true }).catch(() => null);
    if (bytes !== size || !after || !sameFileVersion(stat, after))
      throw new Error("The file changed while it was being read. Try again.");
    // At the preview boundary the last UTF-8 character may still need more bytes.
    const text = preview
      ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(preview, {
          stream: bytes > preview.length,
        })
      : undefined;
    return {
      path: name,
      absolute,
      bytes,
      digest: hash.digest("hex"),
      ...(text !== undefined ? { text, truncated: bytes > PREVIEW_BYTES } : {}),
    };
  } finally {
    await file.close();
  }
}
