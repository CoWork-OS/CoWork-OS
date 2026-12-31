import { describe, expect, it } from "vitest";
import { recallPicture, rememberPicture, rememberPictureSize } from "../shown-pictures";

type PictureFile = Parameters<typeof rememberPicture>[2];
const file = (content: string) => ({ fileType: "image", content }) as PictureFile;

describe("shown pictures", () => {
  it("recalls a picture with its size, per workspace", () => {
    rememberPicture("a.png", "/one", file("data:a"));
    rememberPictureSize("a.png", "/one", { naturalWidth: 1100, naturalHeight: 600 });
    expect(recallPicture("a.png", "/one")).toMatchObject({
      file: { content: "data:a" },
      width: 1100,
      height: 600,
    });
    expect(recallPicture("a.png", "/two")).toBeUndefined();
  });

  it("keeps the size of an unchanged file and forgets it for a new version", () => {
    rememberPicture("b.png", "/one", file("data:b"));
    rememberPictureSize("b.png", "/one", { naturalWidth: 10, naturalHeight: 20 });
    rememberPicture("b.png", "/one", file("data:b"));
    expect(recallPicture("b.png", "/one")?.width).toBe(10);
    rememberPicture("b.png", "/one", file("data:b2"));
    expect(recallPicture("b.png", "/one")).toEqual({ file: file("data:b2") });
  });

  it("lets the oldest go when there are too many, and never keeps a huge one", () => {
    const big = "x".repeat(20_000_000);
    for (const name of ["1", "2", "3"]) rememberPicture(name, "/big", file(big));
    expect(recallPicture("1", "/big")).toBeUndefined();
    expect(recallPicture("3", "/big")).toBeDefined();
    rememberPicture("huge", "/big", file("x".repeat(50_000_000)));
    expect(recallPicture("huge", "/big")).toBeUndefined();
    expect(recallPicture("3", "/big")).toBeDefined();
  });
});
