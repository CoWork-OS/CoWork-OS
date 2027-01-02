/**
 * Plays a sound file of the project.
 *   SoundPlayer  asks for the file once it is on screen; nothing stands there when it is gone
 *   Sound        the player itself, for an address that is already here
 */
import { useEffect, useRef, useState } from "react";
import type { StudioSoundAnswer } from "../../../shared/studio";
import { hasMediaUrlExpired } from "../../utils/videoPlayback";
import { useOnScreen } from "./FramePicture";

/** Starting one sound stops the one before. */
let playing: HTMLAudioElement | null = null;

export function Sound({
  name,
  url,
  titled = false,
  onExpired,
}: {
  name: string;
  url: string;
  /** Shows the name of the file above the player. */
  titled?: boolean;
  /** The address of a long file works for an hour. */
  onExpired: () => void;
}) {
  const [readAt, setReadAt] = useState({ url, at: Date.now() });
  const [broken, setBroken] = useState<string | null>(null);
  if (readAt.url !== url) setReadAt({ url, at: Date.now() });
  return (
    <div className="fs-sound">
      {titled && (
        <span className="fs-sound-name" title={name}>
          {name.split(/[\\/]/).at(-1)}
        </span>
      )}
      {broken === url ? (
        <span className="fs-quiet">CoWork OS can't play this sound file.</span>
      ) : (
        <audio
          src={url}
          controls
          preload="metadata"
          aria-label={`Play ${name}`}
          onPlay={({ currentTarget }) => {
            if (playing !== currentTarget) playing?.pause();
            playing = currentTarget;
          }}
          onError={() => {
            if (hasMediaUrlExpired(url, readAt.at)) onExpired();
            else setBroken(url);
          }}
        />
      )}
    </div>
  );
}

export function SoundPlayer({
  id,
  name,
  titled,
  load,
}: {
  /** Another id means another file, or another state of it. */
  id: string;
  name: string;
  titled?: boolean;
  load: () => Promise<StudioSoundAnswer>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(ref);
  // Stays wanted: asking again gives a long file another address, and the player starts over.
  const [wanted, setWanted] = useState(false);
  if (onScreen && !wanted) setWanted(true);
  const latest = useRef(load);
  latest.current = load;
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ id: string; is: StudioSoundAnswer } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    void latest
      .current()
      .catch((error: unknown) => ({ problem: String(error) }))
      .then((is) => {
        if (current) setAnswer({ id, is });
      });
    return () => {
      current = false;
    };
  }, [wanted, id, attempt]);
  const is = answer?.id === id ? answer.is : null;
  return (
    <div ref={ref} className="fs-sound-place" data-waiting={!is || undefined}>
      {is && "url" in is && (
        <Sound
          name={name}
          url={is.url}
          titled={titled}
          onExpired={() => setAttempt((count) => count + 1)}
        />
      )}
    </div>
  );
}
