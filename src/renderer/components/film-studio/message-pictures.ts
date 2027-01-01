/** Pictures that were pasted into a message box and wait to be sent. */
import { STUDIO_LIMITS, type StudioNewPicture } from "../../../shared/studio";

export interface DraftPicture {
  id: string;
  file: File;
  /** Shows the picture in the box until it is sent or taken out (`releasePictures`). */
  url: string;
}

const TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Files of a paste. Cells of a spreadsheet come as text and as a picture of it: those are text. */
export function pastedFiles(clipboard: DataTransfer): File[] {
  if (clipboard.getData("text/plain") && clipboard.getData("text/html")) return [];
  return [...clipboard.files];
}

/** What can be added to a message that has `already` pictures, and why the rest can not. */
export function takePictures(
  files: readonly File[],
  already: number,
): { pictures: DraftPicture[]; problem: string | null } {
  const { messagePictures, pictureBytes } = STUDIO_LIMITS;
  const shown = files.filter((file) => TYPES.includes(file.type));
  const small = shown.filter((file) => file.size <= pictureBytes);
  const taken = small.slice(0, Math.max(0, messagePictures - already));
  const problem =
    shown.length < files.length
      ? "Only PNG, JPEG and WebP pictures can be added."
      : small.length < shown.length
        ? `A picture can have up to ${pictureBytes / 1024 ** 2} MB.`
        : taken.length < small.length
          ? `A message can have up to ${messagePictures} pictures.`
          : null;
  return {
    pictures: taken.map((file) => ({
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
    })),
    problem,
  };
}

export function releasePictures(pictures: readonly DraftPicture[] = []): void {
  for (const { url } of pictures) URL.revokeObjectURL(url);
}

/** The files as they are sent. One that was deleted since it was pasted can't be read. */
export function readPictures(pictures: readonly DraftPicture[]): Promise<StudioNewPicture[]> {
  return Promise.all(
    pictures.map(
      ({ file }) =>
        new Promise<StudioNewPicture>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () =>
            reject(new Error("A picture could not be read. Take it out and paste it again."));
          reader.onload = () => resolve({ data: String(reader.result).replace(/^[^,]*,/, "") });
          reader.readAsDataURL(file);
        }),
    ),
  );
}
