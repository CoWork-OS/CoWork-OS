import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareImagePreviewCopy } from "../image-preview-convert";

describe("prepareImagePreviewCopy", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "image-preview-test-"));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it("turns a TIFF into a picture the app can show, the right way up", async () => {
    const file = path.join(dir, "scan.tiff");
    await sharp({ create: { width: 40, height: 20, channels: 4, background: "#f008" } })
      .withMetadata({ orientation: 6 })
      .tiff({ compression: "lzw" })
      .toFile(file);
    const copy = await prepareImagePreviewCopy(file, await fs.stat(file), { cacheDir: dir });
    const shown = await sharp(copy.path).metadata();
    expect(copy.mimeType).toBe("image/webp");
    expect(shown).toMatchObject({ format: "webp", width: 20, height: 40, hasAlpha: true });
  });

  it("converts HEIC with the program of the computer it runs on", async () => {
    const commands: string[] = [];
    const run = async (command: string, args: string[]) => {
      commands.push(command);
      await fs.writeFile(args.at(-1)!, "jpeg");
      return "";
    };
    for (const platform of ["darwin", "linux"] as const) {
      const copy = await prepareImagePreviewCopy(
        `/photos/${platform}.HEIC`,
        { size: 1, mtimeMs: 1, ino: 1, ctimeMs: 1, blocks: 0, dev: 1 },
        { run, platform, cacheDir: dir },
      );
      expect(copy.mimeType).toBe("image/jpeg");
      expect(await fs.readFile(copy.path, "utf8")).toBe("jpeg");
    }
    expect(commands).toEqual(["/usr/bin/sips", "heif-convert"]);
  });
});
