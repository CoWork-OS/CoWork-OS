import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STUDIO_LIMITS } from "../../../../shared/studio";
import { MessageBoxes } from "../message-drafts";
import { pastedFiles, takePictures } from "../message-pictures";

const file = (type: string, size = 1) => ({ type, size, name: "a" }) as File;
const png = () => file("image/png");
const clipboard = (files: File[], texts: Record<string, string> = {}) =>
  ({ files, getData: (type: string) => texts[type] ?? "" }) as unknown as DataTransfer;

const revoke = vi.fn();
beforeEach(() => {
  let count = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++count}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(revoke);
});
afterEach(() => {
  vi.restoreAllMocks();
  revoke.mockReset();
});

describe("a paste into a message box", () => {
  it("takes a screenshot, a picture of a web page and a copied file", () => {
    expect(pastedFiles(clipboard([png()]))).toHaveLength(1);
    expect(pastedFiles(clipboard([png()], { "text/html": "<img>" }))).toHaveLength(1);
    expect(pastedFiles(clipboard([png()], { "text/plain": "still.png" }))).toHaveLength(1);
  });

  it("leaves text and the cells of a spreadsheet to the text box", () => {
    expect(pastedFiles(clipboard([], { "text/plain": "Darker" }))).toEqual([]);
    const cells = { "text/plain": "1\t2", "text/html": "<table>" };
    expect(pastedFiles(clipboard([png()], cells))).toEqual([]);
  });

  it("adds what it can and says why the rest stays out", () => {
    const { messagePictures, pictureBytes } = STUDIO_LIMITS;
    expect(takePictures([png(), file("image/jpeg")], 0)).toMatchObject({
      pictures: [{ url: "blob:1" }, { url: "blob:2" }],
      problem: null,
    });
    const mixed = takePictures([png(), file("application/pdf")], 0);
    expect(mixed.pictures).toHaveLength(1);
    expect(mixed.problem).toBe("Only PNG, JPEG and WebP pictures can be added.");
    const large = takePictures([file("image/png", pictureBytes + 1)], 0);
    expect(large).toEqual({ pictures: [], problem: "A picture can have up to 20 MB." });
    const full = takePictures([png(), png()], messagePictures - 1);
    expect(full.pictures).toHaveLength(1);
    expect(full.problem).toBe("A message can have up to 5 pictures.");
  });
});

describe("pictures in a draft", () => {
  it("stay when sending fails and are gone once it worked", async () => {
    const boxes = new MessageBoxes();
    const { pictures } = takePictures([png()], 0);
    boxes.change("film", (draft) => ({ ...draft, body: "Like this", pictures }));
    await boxes.send("film", async () => ({ ok: false, error: "Try again." }));
    expect(boxes.get("film")).toMatchObject({ draft: { pictures }, error: "Try again." });
    expect(revoke).not.toHaveBeenCalled();

    // Somebody asked for an answer to another agent while it was on its way.
    const sending = boxes.send("film", async () => ({ ok: true }));
    boxes.change("film", (draft) => ({ ...draft, to: { everyone: false, seatIds: ["b"] } }));
    await sending;
    expect(boxes.get("film").draft).toMatchObject({ body: "", to: { seatIds: ["b"] } });
    expect(boxes.get("film").draft.pictures).toBeUndefined();
    expect(revoke).toHaveBeenCalledWith("blob:1");
  });
});
