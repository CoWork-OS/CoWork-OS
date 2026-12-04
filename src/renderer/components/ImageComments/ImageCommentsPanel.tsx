import { useEffect, useRef, useState } from "react";
import { Send, Trash2 } from "lucide-react";
import {
  MAX_IMAGE_PIN_TEXT,
  type ImagePin,
  type ImageVersion,
} from "../../../shared/image-versions";

type ImageCommentsPanelProps = {
  pins: readonly ImagePin[];
  activePinId: string | null;
  onSelectPin: (id: string) => void;
  onChangePin: (id: string, text: string) => void;
  onRemovePin: (id: string) => void;
  onSend: () => void;
  sending: boolean;
  status: string;
  versions: readonly ImageVersion[];
  /** File name of the version shown. */
  currentName: string;
  workspacePath: string;
  onSelectVersion: (version: ImageVersion, src: string) => void;
};

function versionLabel(version: ImageVersion): string {
  return version.version === 1 ? "Original" : `v${version.version}`;
}

/** A version's thumbnail, read the same way the viewer reads the image. */
function VersionThumb({
  version,
  workspacePath,
  current,
  onSelect,
}: {
  version: ImageVersion;
  workspacePath: string;
  current: boolean;
  onSelect: (src: string) => void;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve(window.electronAPI.readFileForViewer(version.path, workspacePath))
      .then((result) => {
        if (
          !cancelled &&
          result?.success &&
          result.data?.fileType === "image" &&
          result.data.content
        )
          setSrc(result.data.content);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [version.path, workspacePath]);
  return (
    <button
      type="button"
      className={`image-version-thumb${current ? " current" : ""}`}
      aria-current={current ? "true" : undefined}
      aria-label={`Show ${versionLabel(version)}`}
      title={version.name}
      disabled={!src}
      onClick={(event) => {
        event.stopPropagation();
        if (src) onSelect(src);
      }}
    >
      {src ? <img src={src} alt="" /> : <span className="image-version-thumb-empty" />}
      <span className="image-version-label">{versionLabel(version)}</span>
    </button>
  );
}

/** The pinned comments on an image, the button that asks for them, and the image's versions. */
export function ImageCommentsPanel({
  pins,
  activePinId,
  onSelectPin,
  onChangePin,
  onRemovePin,
  onSend,
  sending,
  status,
  versions,
  currentName,
  workspacePath,
  onSelectVersion,
}: ImageCommentsPanelProps) {
  const inputRefs = useRef(new Map<string, HTMLTextAreaElement>());
  useEffect(() => {
    if (activePinId) inputRefs.current.get(activePinId)?.focus();
  }, [activePinId]);
  const ready = pins.some((pin) => pin.text.trim());

  return (
    <aside
      className="image-comments-panel"
      aria-label="Comments on this image"
      onClick={(event) => event.stopPropagation()}
    >
      <div className="image-comments-title">Comments</div>
      {pins.length === 0 ? (
        <p className="image-comments-hint">
          Click the image where you want something changed, then say what. All your comments are
          asked for as one edit, saved as a new version.
        </p>
      ) : (
        <ol className="image-comments-list">
          {pins.map((pin, index) => (
            <li
              key={pin.id}
              className={`image-comment${pin.id === activePinId ? " active" : ""}`}
              onClick={() => onSelectPin(pin.id)}
            >
              <span className="image-comment-number" aria-hidden="true">
                {index + 1}
              </span>
              <textarea
                ref={(element) => {
                  if (element) inputRefs.current.set(pin.id, element);
                  else inputRefs.current.delete(pin.id);
                }}
                className="image-comment-input"
                aria-label={`Comment ${index + 1}`}
                placeholder="What should change here?"
                rows={2}
                maxLength={MAX_IMAGE_PIN_TEXT}
                value={pin.text}
                disabled={sending}
                onChange={(event) => onChangePin(pin.id, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && ready) {
                    event.preventDefault();
                    onSend();
                  }
                }}
              />
              <button
                type="button"
                className="image-comment-remove"
                aria-label={`Remove comment ${index + 1}`}
                title="Remove"
                disabled={sending}
                onClick={(event) => {
                  event.stopPropagation();
                  onRemovePin(pin.id);
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        className="image-comments-send"
        disabled={!ready || sending}
        onClick={onSend}
      >
        <Send size={14} aria-hidden="true" />
        {sending ? "Asking…" : "Ask for these changes"}
      </button>
      {status && (
        <p className="image-comments-status" role="status">
          {status}
        </p>
      )}
      {versions.length > 1 && (
        <div className="image-versions" aria-label="Versions">
          <div className="image-comments-title">Versions</div>
          <div className="image-versions-strip">
            {versions.map((version) => (
              <VersionThumb
                key={version.path}
                version={version}
                workspacePath={workspacePath}
                current={version.name === currentName}
                onSelect={(src) => onSelectVersion(version, src)}
              />
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
