/**
 * Pictures the person puts into a message of the channel. They are kept in the workspace, where
 * sessions keep what is pasted too, so that every agent on this computer can open them. The store
 * and the window know only their names; the folder follows from the message.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { STUDIO_LIMITS, type StudioNewPicture } from "../../../shared/studio";
import { resolveInside } from "./project-paths";

const OUTSIDE = "The folder for pasted pictures must be inside the workspace.";

const folderOf = (messageId: string) => [".cowork", "uploads", `studio-${messageId}`];

/** Where a picture of a message lies, relative to the workspace. */
export const messagePicturePath = (messageId: string, name: string): string =>
  path.join(...folderOf(messageId), name);

/** By its first bytes: what the window says about a file is not enough. */
function extensionOf(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "jpg";
  const riff = bytes.toString("latin1", 0, 4) === "RIFF";
  return riff && bytes.toString("latin1", 8, 12) === "WEBP" ? "webp" : null;
}

/** `picture-1.png`: names are made here, so they can carry neither a path nor words for an agent. */
function checked(pictures: readonly StudioNewPicture[]): Array<{ name: string; bytes: Buffer }> {
  if (pictures.length > STUDIO_LIMITS.messagePictures) {
    throw new Error(`A message can have up to ${STUDIO_LIMITS.messagePictures} pictures.`);
  }
  return pictures.map(({ data }, index) => {
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > STUDIO_LIMITS.pictureBytes) {
      throw new Error(`A picture can have up to ${STUDIO_LIMITS.pictureBytes / 1024 ** 2} MB.`);
    }
    const extension = extensionOf(bytes);
    if (!extension) throw new Error("Only PNG, JPEG and WebP pictures can be sent.");
    return { name: `picture-${index + 1}.${extension}`, bytes };
  });
}

/** Saves all of them or none. `root` is the workspace with its links resolved. */
export async function saveMessagePictures(
  root: string,
  messageId: string,
  pictures: readonly StudioNewPicture[],
): Promise<string[]> {
  const files = checked(pictures);
  const parts = folderOf(messageId);
  // One folder at a time: a link on the way must not make folders somewhere else.
  for (let depth = 1; depth <= parts.length; depth++) {
    const folder = await resolveInside(root, path.join(...parts.slice(0, depth)), OUTSIDE);
    await fs.mkdir(folder, { recursive: true });
  }
  try {
    for (const { name, bytes } of files) {
      const file = await resolveInside(root, messagePicturePath(messageId, name), OUTSIDE);
      await fs.writeFile(file, bytes, { flag: "wx" });
    }
  } catch (error) {
    await removeMessagePictures(root, messageId);
    throw error;
  }
  return files.map(({ name }) => name);
}

/** For a message that was not stored after all. */
export async function removeMessagePictures(root: string, messageId: string): Promise<void> {
  const folder = await resolveInside(root, path.join(...folderOf(messageId)), OUTSIDE);
  await fs.rm(folder, { recursive: true, force: true });
}
