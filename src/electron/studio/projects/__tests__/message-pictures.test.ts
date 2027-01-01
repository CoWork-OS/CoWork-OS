import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STUDIO_LIMITS } from "../../../../shared/studio";
import {
  messagePicturePath,
  removeMessagePictures,
  saveMessagePictures,
} from "../message-pictures";

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const JPEG = Buffer.from([255, 216, 255, 224, 2]);
const WEBP = Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1");
const sent = (...files: Buffer[]) => files.map((bytes) => ({ data: bytes.toString("base64") }));

let root: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "message-pictures-")));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("pictures of a message", () => {
  it("keeps them in the workspace under names made here", async () => {
    const names = await saveMessagePictures(root, "m1", sent(PNG, JPEG, WEBP));
    expect(names).toEqual(["picture-1.png", "picture-2.jpg", "picture-3.webp"]);
    expect(fs.readFileSync(path.join(root, messagePicturePath("m1", names[1])))).toEqual(JPEG);
    await removeMessagePictures(root, "m1");
    expect(fs.readdirSync(path.join(root, ".cowork", "uploads"))).toEqual([]);
  });

  it("keeps none when one of them is no picture", async () => {
    await expect(
      saveMessagePictures(root, "m1", sent(PNG, Buffer.from("<svg onload=x>"))),
    ).rejects.toThrow("Only PNG, JPEG and WebP");
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("refuses too many and too large ones", async () => {
    const many = Array.from({ length: STUDIO_LIMITS.messagePictures + 1 }, () => PNG);
    await expect(saveMessagePictures(root, "m1", sent(...many))).rejects.toThrow("up to 5");
    const large = Buffer.concat([PNG, Buffer.alloc(STUDIO_LIMITS.pictureBytes)]);
    await expect(saveMessagePictures(root, "m1", sent(large))).rejects.toThrow("up to 20 MB");
  });

  it("does not follow a link out of the workspace", async () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "elsewhere-"));
    try {
      fs.symlinkSync(elsewhere, path.join(root, ".cowork"));
      await expect(saveMessagePictures(root, "m1", sent(PNG))).rejects.toThrow(
        "inside the workspace",
      );
      expect(fs.readdirSync(elsewhere)).toEqual([]);
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});
