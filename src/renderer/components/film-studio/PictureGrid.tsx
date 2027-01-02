/**
 * Small pictures of an agent's session (`seatId`) or of a message (`messageId`). A click opens
 * one large, and from there the others. Each is asked for once it is on screen.
 *   PictureGrid    beside one another, under the text
 *   PictureInText  one where the text names it
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { studioRequest } from "../../state/film-studio-store";
import { ImageLightbox } from "../ImageLightbox";
import {
  PICTURE_LARGE,
  PICTURE_SMALL,
  PictureLoader,
  useOnScreen,
  type FrameAnswer,
} from "./FramePicture";

type Owner = { filmId: string } & (
  | { seatId: string; messageId?: undefined }
  | { messageId: string; seatId?: undefined }
);

interface Picture {
  id: string;
  name: string;
}

interface PictureRequest {
  filmId: string;
  seatId?: string;
  messageId?: string;
  pictureId: string;
  width: number;
}

const loader = new PictureLoader<PictureRequest>(
  ({ seatId, messageId, pictureId, width }) => `${messageId ?? seatId}/${pictureId}/${width}`,
  ({ filmId, seatId = "", messageId, pictureId, width }) =>
    messageId === undefined
      ? studioRequest("seats.picture", { filmId, seatId, pictureId, width })
      : studioRequest("messages.picture", { filmId, messageId, name: pictureId, width }),
);

/** The picture once it is wanted; the last answer stays while the next one loads. */
function usePicture(
  wanted: boolean,
  { filmId, seatId, messageId, pictureId, width }: PictureRequest,
) {
  const [answer, setAnswer] = useState<{ id: string; is: FrameAnswer } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    const { promise, release } = loader.load({ filmId, seatId, messageId, pictureId, width });
    void promise.then((is) => {
      if (current && is) setAnswer({ id: pictureId, is });
    });
    return () => {
      current = false;
      release();
    };
  }, [wanted, filmId, seatId, messageId, pictureId, width]);
  return answer?.id === pictureId ? answer.is : null;
}

const fileName = (name: string) => name.split(/[\\/]/).at(-1) ?? name;

function Thumbnail({
  owner,
  picture,
  label,
  tabIndex,
  onOpen,
}: {
  owner: Owner;
  picture: Picture;
  label: string;
  tabIndex?: number;
  onOpen: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const answer = usePicture(useOnScreen(ref), {
    ...owner,
    pictureId: picture.id,
    width: PICTURE_SMALL,
  });
  const problem = answer && "problem" in answer ? answer.problem : null;
  return (
    <button
      ref={ref}
      type="button"
      className="fs-frame fs-update-picture"
      title={problem ? `${picture.name}: ${problem}` : picture.name}
      aria-label={label}
      tabIndex={tabIndex}
      onClick={onOpen}
    >
      {answer && "dataUrl" in answer && <img src={answer.dataUrl} alt="" draggable={false} />}
      {problem && <span className="fs-frame-note">{fileName(picture.name)}</span>}
    </button>
  );
}

/** A picture in the middle of a text. `words` say what it shows, and stand there when it is gone. */
export function PictureInText({
  picture,
  words,
  ...owner
}: Owner & { picture: Picture; words: string }): ReactNode {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const answer = usePicture(useOnScreen(ref), {
    ...owner,
    pictureId: picture.id,
    width: PICTURE_LARGE,
  });
  if (answer && "problem" in answer) {
    return (
      <span className="fs-quiet" title={`${picture.name}: ${answer.problem}`}>
        [{words}]
      </span>
    );
  }
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="fs-frame fs-text-picture"
        data-empty={!answer || undefined}
        title={picture.name}
        aria-label={`Open ${words}`}
        onClick={() => setOpen(true)}
      >
        {answer && <img src={answer.dataUrl} alt={words} draggable={false} />}
      </button>
      {open && (
        <LargePicture
          owner={owner}
          pictures={[picture]}
          index={0}
          onSelect={() => undefined}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function LargePicture({
  owner,
  pictures,
  index,
  onSelect,
  onClose,
}: {
  owner: Owner;
  pictures: readonly Picture[];
  index: number;
  onSelect: (index: number) => void;
  onClose: () => void;
}) {
  const picture = pictures[index];
  const answer = usePicture(true, { ...owner, pictureId: picture.id, width: PICTURE_LARGE });
  return (
    <ImageLightbox
      src={answer && "dataUrl" in answer ? answer.dataUrl : undefined}
      loadError={answer && "problem" in answer ? answer.problem : null}
      fileName={fileName(picture.name)}
      meta={picture.name}
      gallery={pictures.length > 1 ? { index, count: pictures.length, onSelect } : undefined}
      onClose={onClose}
    />
  );
}

export function PictureGrid<P extends Picture>({
  pictures,
  shown = pictures.length,
  describe,
  tabIndex,
  ...owner
}: Owner & {
  pictures: readonly P[];
  /** How many stand in the grid; the large view goes through all. */
  shown?: number;
  /** Comes before the name of the file, such as "Made". */
  describe: (picture: P) => string;
  tabIndex?: number;
}) {
  // By name: a picture the agent looks at again moves to the end of the list.
  const [openName, setOpenName] = useState<string | null>(null);
  const open = pictures.findIndex((picture) => picture.name === openName);
  return (
    <>
      <ul className="fs-update-pictures" aria-label="Pictures">
        {pictures.slice(0, shown).map((picture) => (
          <li key={picture.id}>
            <Thumbnail
              owner={owner}
              picture={picture}
              label={`${describe(picture)} ${fileName(picture.name)}`}
              tabIndex={tabIndex}
              onOpen={() => setOpenName(picture.name)}
            />
          </li>
        ))}
      </ul>
      {open >= 0 && (
        <LargePicture
          owner={owner}
          pictures={pictures}
          index={open}
          onSelect={(index) => setOpenName(pictures[index]?.name ?? null)}
          onClose={() => setOpenName(null)}
        />
      )}
    </>
  );
}
