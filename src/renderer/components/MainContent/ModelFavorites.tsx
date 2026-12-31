import { useEffect, useRef, useState } from "react";
import { Star, X } from "lucide-react";
import type { LLMModelInfo, LLMProviderInfo, LLMProviderType } from "../../../shared/types";

const KEY = "cowork.modelFavorites.v1";
const UPDATED = "cowork:model-favorites-changed";
const LIMIT = 8;
type Favorite = { provider: string; key: string; label: string };
const text = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.length <= 256 &&
  !/[\r\n\0]/.test(value);

export function readModelFavorites(raw: string | null): Favorite[] {
  try {
    const list: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(list)) return [];
    const result: Favorite[] = [];
    for (const candidate of list.slice(0, LIMIT)) {
      if (!candidate || !text(candidate.provider) || !text(candidate.key) || !text(candidate.label))
        continue;
      const { provider, key, label } = candidate;
      if (!result.some((m) => m.provider === provider && m.key === key))
        result.push({ provider, key, label });
    }
    return result;
  } catch {
    return [];
  }
}

function read() {
  try {
    return readModelFavorites(window.localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

export function useModelFavorites() {
  const [favorites, setFavorites] = useState(read);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const refresh = () => setFavorites(read());
    const storage = (event: StorageEvent) => {
      if (!event.key || event.key === KEY) refresh();
    };
    window.addEventListener("storage", storage);
    window.addEventListener(UPDATED, refresh);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener(UPDATED, refresh);
    };
  }, []);
  const toggle = (provider: string, key: string, label: string) => {
    const current = read();
    const others = current.filter((f) => f.provider !== provider || f.key !== key);
    const add = others.length === current.length;
    if (add && current.length >= LIMIT)
      return setMessage("Remove a favorite to add another. You can save up to eight.");
    if (!text(provider) || !text(key) || !text(label))
      return setMessage("This model cannot be saved as a favorite.");
    try {
      window.localStorage.setItem(
        KEY,
        JSON.stringify(add ? [{ provider, key, label }, ...others] : others),
      );
      window.dispatchEvent(new Event(UPDATED));
      setMessage("");
    } catch {
      setMessage("Favorites could not be saved on this computer.");
    }
  };
  return { favorites, toggle, message };
}

/** A favorite is only a shortcut. On use, resolve it against the current catalog and
 * reuse the normal model selection path, including any required handoff review. */
export function ModelFavorites({
  providers,
  onSelect,
}: {
  providers: LLMProviderInfo[];
  onSelect: (provider: LLMProviderType, key: string, info: LLMModelInfo) => void;
}) {
  const { favorites, toggle, message } = useModelFavorites();
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState("");
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const select = async (favorite: Favorite, provider: LLMProviderInfo) => {
    const seq = ++request.current;
    setLoading(JSON.stringify([favorite.provider, favorite.key]));
    setProblem("");
    try {
      const current = await window.electronAPI.getProviderModels(provider.type);
      if (request.current !== seq) return;
      const model = current?.find((entry) => entry.key === favorite.key);
      if (!model)
        return setProblem(
          "That model is unavailable. Choose a different model or remove this favorite.",
        );
      onSelect(provider.type, model.key, model);
    } catch {
      if (request.current === seq)
        setProblem("Could not check the current models. Your selection is unchanged.");
    } finally {
      if (request.current === seq) setLoading("");
    }
  };
  if (!favorites.length) return null;
  return (
    <div className="model-favorites" role="group" aria-label="Favorite models">
      <div className="model-favorites-row">
        <Star aria-hidden size={14} />
        {favorites.map((favorite) => {
          const provider = providers.find((p) => p.configured && p.type === favorite.provider);
          const id = JSON.stringify([favorite.provider, favorite.key]);
          const label = (provider?.name ?? favorite.provider) + " · " + favorite.label;
          return (
            <span key={id} className="model-favorite">
              <button
                type="button"
                disabled={!provider}
                aria-label={"Use favorite " + label}
                title={
                  provider
                    ? label + " · " + favorite.key
                    : "Reconnect " + favorite.provider + " to use this favorite"
                }
                onBlur={() => {
                  request.current++;
                  setLoading("");
                }}
                onClick={() => {
                  if (provider) void select(favorite, provider);
                }}
              >
                {loading === id ? "Checking…" : label}
              </button>
              <button
                type="button"
                onClick={() => toggle(favorite.provider, favorite.key, favorite.label)}
                aria-label={"Remove favorite " + label}
                title="Remove favorite"
              >
                <X size={12} />
              </button>
            </span>
          );
        })}
      </div>
      {(problem || message) && <div role="status">{problem || message}</div>}
    </div>
  );
}
