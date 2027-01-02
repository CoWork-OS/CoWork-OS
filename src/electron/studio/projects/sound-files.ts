/** The address at which the window plays a sound file of a project. */
import { readFile, stat } from "node:fs/promises";
import * as path from "node:path";
import { STUDIO_SOUND_FILE } from "../../../shared/studio";
import { createMediaPlaybackUrl } from "../../media/media-protocol";

const TYPES: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".aac": "audio/aac",
};
/** A spoken line goes along with the answer. A longer file is streamed while it plays. */
const SENT_WHOLE_BYTES = 4 * 1024 * 1024;

/** The caller has checked that `absolute` may be read; `root` is a folder above it. */
export async function soundUrl(absolute: string, root: string): Promise<string> {
  const mimeType = TYPES[path.extname(absolute).toLowerCase()];
  if (!STUDIO_SOUND_FILE.test(absolute) || !mimeType) throw new Error("This is not a sound file.");
  const file = await stat(absolute);
  if (!file.isFile() || !file.size) throw new Error("This is not a sound file.");
  if (file.size <= SENT_WHOLE_BYTES)
    return `data:${mimeType};base64,${(await readFile(absolute)).toString("base64")}`;
  return createMediaPlaybackUrl({ resolvedPath: absolute, workspaceRoot: root, mimeType });
}
