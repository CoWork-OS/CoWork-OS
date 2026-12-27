import { useEffect, useRef, useState } from "react";
import type { MemoryLayerPreviewPayload } from "../../../shared/types";
import { translate } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { useTranslation } from "../../i18n/useTranslation";
import { SettingsBadge } from "./SettingsRow";

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** The layers of the wake-up preview: what each adds to prompts and its budget. */
export function WakeUpLayersView({
  preview,
  language = getLanguage(),
}: {
  preview: MemoryLayerPreviewPayload | null;
  language?: SupportedLanguage;
}) {
  if (!preview) {
    return (
      <div className="settings-empty" lang={language}>
        {translate(language, "settings.memory.wakeUp.loading")}
      </div>
    );
  }
  return (
    <div className="memory-layer-grid" lang={language}>
      {preview.layers.map((layer) => (
        <div key={layer.layer} className="memory-layer-card">
          <div className="memory-hub-row">
            <div className="memory-hub-section-title">{layer.title}</div>
            <SettingsBadge tone={layer.injectedByDefault ? "success" : "neutral"}>
              {layer.injectedByDefault
                ? translate(language, "settings.memory.wakeUp.injected")
                : translate(language, "settings.memory.wakeUp.onDemand")}
            </SettingsBadge>
          </div>
          <p className="settings-form-hint">{layer.description}</p>
          <div className="memory-hub-caption">
            {translate(language, "settings.memory.wakeUp.tokensUsed", {
              count: layer.budget.usedTokens,
            })}
            {layer.budget.excludedCount > 0
              ? ` • ${translate(
                  language,
                  layer.budget.excludedCount === 1
                    ? "settings.memory.wakeUp.excludedFragments.one"
                    : "settings.memory.wakeUp.excludedFragments.many",
                  { count: layer.budget.excludedCount },
                )}`
              : ""}
          </div>
          {layer.includedText ? (
            <pre className="memory-layer-text">{layer.includedText}</pre>
          ) : (
            <div className="settings-empty">
              {translate(language, "settings.memory.wakeUp.noInlinePayload")}
            </div>
          )}
          {layer.excludedText && <p className="settings-form-hint">{layer.excludedText}</p>}
        </div>
      ))}
    </div>
  );
}

/**
 * The preview of what the wake-up layers add to a prompt in this workspace; reloaded when
 * `refreshKey` changes (a setting that shapes it changed, a memory was promoted).
 */
export function WakeUpLayersPreview({
  workspaceId,
  refreshKey,
  onError,
}: {
  workspaceId: string;
  refreshKey: string;
  onError: (message: string) => void;
}) {
  const { language } = useTranslation();
  const [preview, setPreview] = useState<MemoryLayerPreviewPayload | null>(null);
  const report = useRef(onError);
  report.current = onError;

  useEffect(() => {
    let cancelled = false;
    window.electronAPI
      .getMemoryLayerPreview(workspaceId)
      .then((next) => {
        if (!cancelled) setPreview(next);
      })
      .catch((error: unknown) => {
        if (!cancelled)
          report.current(
            errorText(error, translate(getLanguage(), "settings.memory.wakeUp.loadFailed")),
          );
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, refreshKey]);

  return <WakeUpLayersView preview={preview} language={language} />;
}
