import { useEffect, useState } from "react";
import { ImagePlus, Link2, Sparkles, X } from "lucide-react";
import {
  TASTE_INTERESTS,
  TASTE_MAX_NOTE_LENGTH,
  TASTE_MAX_REFERENCES,
  TASTE_MIN_REFERENCES,
  TASTE_VIBES,
  isTasteSummaryStale,
  type TasteInterestId,
  type TasteProfile,
  type TasteReference,
  type TasteVibeId,
} from "../../../shared/taste";
import { referencesForSave, type UseTasteProfile } from "../../hooks/useTasteProfile";
import { useTranslation } from "../../i18n/useTranslation";
import { tasteInterestLabel, tasteVibeLabel } from "./taste-copy";
import "./taste-editor.css";

interface TasteEditorProps {
  taste: UseTasteProfile;
  /** "onboarding" hides the summary and on/off switch and uses the onboarding palette. */
  variant: "settings" | "onboarding";
}

function hostOf(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function toggle<T extends string>(list: T[], id: T): T[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

function ReferenceTile({
  reference,
  thumbnail,
  onRemove,
  onNote,
}: {
  reference: TasteReference;
  thumbnail?: string;
  onRemove: () => void;
  onNote: (note: string) => void;
}) {
  const [note, setNote] = useState(reference.note ?? "");
  const { t } = useTranslation();
  useEffect(() => setNote(reference.note ?? ""), [reference.note]);
  const commit = () => {
    if (note.trim() !== (reference.note ?? "")) onNote(note.trim());
  };
  return (
    <li className="taste-ref">
      <div className="taste-ref-preview">
        {reference.kind === "image" && thumbnail ? (
          <img src={thumbnail} alt={reference.label} draggable={false} />
        ) : (
          <div className="taste-ref-site">
            <Link2 size={16} aria-hidden="true" />
            <span>{reference.kind === "url" ? hostOf(reference.url) : reference.label}</span>
          </div>
        )}
        <button
          type="button"
          className="taste-ref-remove"
          onClick={onRemove}
          aria-label={t("taste.removeAria", { label: reference.label })}
          title={t("taste.removeTitle")}
        >
          <X size={12} aria-hidden="true" />
        </button>
      </div>
      <input
        className="taste-ref-note"
        value={note}
        maxLength={TASTE_MAX_NOTE_LENGTH}
        placeholder={t("taste.notePlaceholder")}
        aria-label={t("taste.noteAria", { label: reference.label })}
        onChange={(e) => setNote(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    </li>
  );
}

export function TasteEditor({ taste, variant }: TasteEditorProps) {
  const { view, save, addImages, describe, saving, describing, error, skipped } = taste;
  const { t, language } = useTranslation();
  const [linkDraft, setLinkDraft] = useState("");
  const [linkError, setLinkError] = useState<"invalid" | "duplicate" | null>(null);
  const [summaryDraft, setSummaryDraft] = useState("");
  const profile: TasteProfile | null = view?.profile ?? null;

  useEffect(() => setSummaryDraft(profile?.summary ?? ""), [profile?.summary]);

  if (!profile) return null;

  const refCount = profile.references.length;
  const full = refCount >= TASTE_MAX_REFERENCES;
  const stale = isTasteSummaryStale(profile);

  const addLink = async () => {
    const url = normalizeUrl(linkDraft);
    if (!url) {
      setLinkError("invalid");
      return;
    }
    if (profile.references.some((ref) => ref.url === url)) {
      setLinkError("duplicate");
      return;
    }
    setLinkError(null);
    const saved = await save({
      references: [...referencesForSave(profile), { kind: "url", url, label: hostOf(url) }],
    });
    if (saved) setLinkDraft("");
  };

  const removeReference = (id: string) =>
    save({ references: referencesForSave(profile).filter((ref) => ref.id !== id) });

  const setNote = (id: string, note: string) =>
    save({
      references: referencesForSave(profile).map((ref) => (ref.id === id ? { ...ref, note } : ref)),
    });

  return (
    <div className={`taste-editor taste-editor-${variant}`} lang={language}>
      <section className="taste-section" aria-labelledby="taste-interests-label">
        <h4 id="taste-interests-label" className="taste-section-title">
          {t("taste.interestsHeading")}
        </h4>
        <div className="taste-chips">
          {TASTE_INTERESTS.map((option) => {
            const selected = profile.interests.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                className={`taste-chip${selected ? " selected" : ""}`}
                aria-pressed={selected}
                onClick={() =>
                  save({ interests: toggle<TasteInterestId>(profile.interests, option.id) })
                }
              >
                {tasteInterestLabel(t, option.id, option.label)}
              </button>
            );
          })}
        </div>
      </section>

      <section className="taste-section" aria-labelledby="taste-vibes-label">
        <h4 id="taste-vibes-label" className="taste-section-title">
          {t("taste.vibesHeading")}
        </h4>
        <div className="taste-chips">
          {TASTE_VIBES.map((option) => {
            const selected = profile.vibes.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                className={`taste-chip${selected ? " selected" : ""}`}
                aria-pressed={selected}
                onClick={() => save({ vibes: toggle<TasteVibeId>(profile.vibes, option.id) })}
              >
                {tasteVibeLabel(t, option.id, option.label)}
              </button>
            );
          })}
        </div>
      </section>

      <section className="taste-section" aria-labelledby="taste-refs-label">
        <div className="taste-section-head">
          <h4 id="taste-refs-label" className="taste-section-title">
            {t("taste.referencesHeading")}
          </h4>
          <span className="taste-count" aria-live="polite">
            {refCount < TASTE_MIN_REFERENCES
              ? t("taste.referencesCountMin", { count: refCount, min: TASTE_MIN_REFERENCES })
              : t("taste.referencesCountSaved", { count: refCount })}
          </span>
        </div>
        <p className="taste-hint">{t("taste.referencesHint", { min: TASTE_MIN_REFERENCES })}</p>

        {refCount > 0 && (
          <ul className="taste-refs">
            {profile.references.map((ref) => (
              <ReferenceTile
                key={ref.id}
                reference={ref}
                thumbnail={view?.thumbnails[ref.id]}
                onRemove={() => void removeReference(ref.id)}
                onNote={(note) => void setNote(ref.id, note)}
              />
            ))}
          </ul>
        )}

        <div className="taste-add-row">
          <button
            type="button"
            className="taste-button"
            onClick={() => void addImages()}
            disabled={full}
          >
            <ImagePlus size={14} aria-hidden="true" />
            {t("taste.addImages")}
          </button>
          <form
            className="taste-link-form"
            onSubmit={(e) => {
              e.preventDefault();
              void addLink();
            }}
          >
            <input
              className="taste-link-input"
              value={linkDraft}
              placeholder={t("taste.linkPlaceholder")}
              aria-label={t("taste.linkAria")}
              disabled={full}
              onChange={(e) => {
                setLinkDraft(e.target.value);
                if (linkError) setLinkError(null);
              }}
            />
            <button
              type="submit"
              className="taste-button"
              disabled={full || !linkDraft.trim() || saving}
            >
              {t("taste.add")}
            </button>
          </form>
        </div>
        {linkError && (
          <p className="taste-error">
            {linkError === "invalid" ? t("taste.linkErrorInvalid") : t("taste.linkErrorDuplicate")}
          </p>
        )}
        {skipped.length > 0 && (
          <ul className="taste-skipped">
            {skipped.map((item) => (
              <li key={item.name}>
                {item.name}: {item.reason}
              </li>
            ))}
          </ul>
        )}
      </section>

      {variant === "settings" && (
        <section className="taste-section" aria-labelledby="taste-summary-label">
          <div className="taste-section-head">
            <h4 id="taste-summary-label" className="taste-section-title">
              {t("taste.summaryHeading")}
            </h4>
            <button
              type="button"
              className="taste-button"
              onClick={() => void describe()}
              disabled={describing || (refCount === 0 && profile.vibes.length === 0)}
            >
              <Sparkles size={14} aria-hidden="true" />
              {describing
                ? t("taste.describing")
                : profile.summary
                  ? t("taste.describeAgain")
                  : t("taste.describe")}
            </button>
          </div>
          <p className="taste-hint">
            {stale && profile.summary ? t("taste.summaryStaleHint") : t("taste.summaryHint")}
          </p>
          <textarea
            className="taste-summary"
            rows={4}
            value={summaryDraft}
            placeholder={t("taste.summaryPlaceholder")}
            onChange={(e) => setSummaryDraft(e.target.value)}
            onBlur={() => {
              if (summaryDraft.trim() !== (profile.summary ?? "")) {
                void save({ summary: summaryDraft });
              }
            }}
          />
          <label className="taste-toggle">
            <input
              type="checkbox"
              checked={profile.enabled}
              onChange={(e) => void save({ enabled: e.target.checked })}
            />
            {t("taste.summaryToggle")}
          </label>
        </section>
      )}

      {error && <p className="taste-error">{error}</p>}
    </div>
  );
}
