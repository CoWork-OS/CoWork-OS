import { readFile } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderPdfPageToPng } from "../../utils/pdf-page-image";
import { downscaleImage } from "../tools/image-utils";
import { approvalPicturePreview } from "../approval-picture";

vi.mock("../../utils/pdf-page-image", () => ({ renderPdfPageToPng: vi.fn() }));
vi.mock("../tools/image-utils", () => ({ downscaleImage: vi.fn() }));

const pad = (head: string | number[], size = 64) =>
  Buffer.concat([Buffer.from(head as string, "latin1"), Buffer.alloc(size)]);
const png = pad("\x89PNG\r\n\x1a\n");
const file = (bytes: Buffer, pdfPage?: number) => ({
  reference: "shots/a.png",
  sha256: "a".repeat(64),
  base64: bytes.toString("base64"),
  ...(pdfPage === undefined ? {} : { pdfPage }),
});

beforeEach(() => vi.resetAllMocks());

describe("the picture on an approval card", () => {
  it.each([
    ["image/png", png],
    ["image/jpeg", pad("\xff\xd8\xff\xe0")],
    ["image/gif", pad("GIF89a")],
    ["image/webp", pad("RIFF\x00\x00\x00\x00WEBPVP8 ")],
    ["image/bmp", pad("BM")],
  ])("sends %s unchanged, typed by its bytes", async (mimeType, bytes) => {
    expect(await approvalPicturePreview(file(bytes))).toEqual({
      reference: "shots/a.png",
      sha256: "a".repeat(64),
      text: "",
      truncated: false,
      picture: { mimeType, base64: bytes.toString("base64") },
    });
    expect(downscaleImage).not.toHaveBeenCalled();
  });

  it.each([
    ["an SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')],
    ["text named like a picture", Buffer.from("This is not a picture at all.")],
    ["an empty file", Buffer.alloc(0)],
  ])("shows nothing for %s", async (_name, bytes) => {
    expect(await approvalPicturePreview(file(bytes))).toBeUndefined();
  });

  it("scales a large picture down, and gives up when it stays too large", async () => {
    const large = pad("\x89PNG\r\n\x1a\n", 3 * 1024 * 1024);
    const small = pad("\xff\xd8\xff\xe0");
    vi.mocked(downscaleImage).mockResolvedValueOnce({ buffer: small, mimeType: "image/jpeg" });
    expect((await approvalPicturePreview(file(large)))?.picture).toEqual({
      mimeType: "image/jpeg",
      base64: small.toString("base64"),
    });
    // The helper returns the original when it cannot scale.
    vi.mocked(downscaleImage).mockResolvedValueOnce({ buffer: large, mimeType: "image/png" });
    expect(await approvalPicturePreview(file(large))).toBeUndefined();
  });

  it("renders the first requested page from the checked PDF bytes", async () => {
    const pdf = Buffer.from("%PDF-1.7 checked bytes");
    let rendered: Buffer | undefined;
    vi.mocked(renderPdfPageToPng).mockImplementationOnce(async (pdfPath) => {
      rendered = await readFile(pdfPath);
      return png;
    });
    expect((await approvalPicturePreview(file(pdf, 3)))?.picture?.mimeType).toBe("image/png");
    expect(renderPdfPageToPng).toHaveBeenCalledWith(expect.any(String), 3);
    expect(rendered).toEqual(pdf);
    // Without a renderer the card names the file and pages instead.
    vi.mocked(renderPdfPageToPng).mockResolvedValueOnce(undefined);
    expect(await approvalPicturePreview(file(pdf, 1))).toBeUndefined();
  });
});
