import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TasteDescribeResult,
  TasteProfile,
  TasteProfileUpdate,
  TasteProfileView,
} from "../../shared/taste";
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

export interface UseTasteProfile {
  view: TasteProfileView | null;
  /** False when this window can't reach the taste profile (for example a browser host). */
  available: boolean;
  loading: boolean;
  saving: boolean;
  describing: boolean;
  error: string | null;
  /** Saved but not added images, with reasons, from the last "Add images". */
  skipped: Array<{ name: string; reason: string }>;
  save: (update: TasteProfileUpdate) => Promise<TasteProfileView | null>;
  addImages: () => Promise<void>;
  describe: () => Promise<TasteDescribeResult | null>;
  reload: () => Promise<void>;
}

/** Every reference as the save API takes it, so a partial edit keeps the rest. */
export function referencesForSave(
  profile: TasteProfile,
): NonNullable<TasteProfileUpdate["references"]> {
  return profile.references.map((ref) => ({
    id: ref.id,
    kind: ref.kind,
    label: ref.label,
    ...(ref.url ? { url: ref.url } : {}),
    ...(ref.note ? { note: ref.note } : {}),
  }));
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function useTasteProfile(): UseTasteProfile {
  const api = typeof window !== "undefined" ? window.electronAPI : undefined;
  const available = Boolean(api?.getTasteProfile && api?.saveTasteProfile);
  const [view, setView] = useState<TasteProfileView | null>(null);
  const [loading, setLoading] = useState(available);
  const [saving, setSaving] = useState(false);
  const [describing, setDescribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Array<{ name: string; reason: string }>>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    if (!api?.getTasteProfile) return;
    try {
      const next = await api.getTasteProfile();
      if (mountedRef.current) setView(next);
    } catch (err) {
      if (mountedRef.current)
        setError(messageOf(err, translate(getLanguage(), "taste.errors.loadFailed")));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void reload();
    if (!api?.onTasteChanged) return;
    return api.onTasteChanged(() => void reload());
  }, [api, reload]);

  const save = useCallback(
    async (update: TasteProfileUpdate) => {
      if (!api?.saveTasteProfile) return null;
      setSaving(true);
      setError(null);
      try {
        const next = await api.saveTasteProfile(update);
        if (mountedRef.current) setView(next);
        return next;
      } catch (err) {
        if (mountedRef.current)
          setError(messageOf(err, translate(getLanguage(), "taste.errors.saveFailed")));
        return null;
      } finally {
        if (mountedRef.current) setSaving(false);
      }
    },
    [api],
  );

  const addImages = useCallback(async () => {
    if (!api?.addTasteImages) return;
    setError(null);
    try {
      const result = await api.addTasteImages();
      if (!mountedRef.current) return;
      setView(result.view);
      setSkipped(result.skipped);
    } catch (err) {
      if (mountedRef.current)
        setError(messageOf(err, translate(getLanguage(), "taste.errors.addImagesFailed")));
    }
  }, [api]);

  const describe = useCallback(async () => {
    if (!api?.describeTaste) return null;
    setDescribing(true);
    setError(null);
    try {
      const result = await api.describeTaste();
      if (!mountedRef.current) return result;
      if (!result.success)
        setError(result.error ?? translate(getLanguage(), "taste.errors.describeFailed"));
      await reload();
      return result;
    } catch (err) {
      if (mountedRef.current)
        setError(messageOf(err, translate(getLanguage(), "taste.errors.describeFailed")));
      return null;
    } finally {
      if (mountedRef.current) setDescribing(false);
    }
  }, [api, reload]);

  return {
    view,
    available,
    loading,
    saving,
    describing,
    error,
    skipped,
    save,
    addImages,
    describe,
    reload,
  };
}
