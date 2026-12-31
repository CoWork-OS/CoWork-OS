import { useRef, type ReactNode } from "react";
import { Laptop } from "lucide-react";
import {
  LOCAL_MODEL_IDLE_MINUTES,
  type LocalModelsState,
  type LocalModelView,
} from "../../shared/local-models";
import { useText } from "../i18n";
import { localModels } from "../i18n/en/local-models";
import type { Translate } from "../i18n/messages";
import {
  localModelsAvailable,
  modelInFocus,
  useLocalModels,
  type LocalModelsControl,
} from "./use-local-models";
import "./local-models.css";

type Text = Translate<(typeof localModels)["messages"]>;

const isBusy = (model: LocalModelView) =>
  model.step === "downloading" || model.step === "checking" || model.step === "starting";

/** Decimal, as downloads and disks are counted: 5.8 GB. */
export function formatSize(bytes: number): string {
  const gigabytes = bytes / 1e9;
  if (gigabytes < 1) return `${Math.round(bytes / 1e6)} MB`;
  return `${gigabytes >= 100 ? Math.round(gigabytes) : gigabytes.toFixed(1)} GB`;
}

/** Binary, as memory is sold: a 16 GB Mac has 16 GB. */
const formatMemory = (bytes: number) => `${Math.round(bytes / 1024 ** 3)} GB`;

/** How long the rest takes at the speed since the download began or went on. */
function useTimeLeft(model: LocalModelView | null, t: Text): string | null {
  const start = useRef<{ id: string; bytes: number; at: number } | null>(null);
  if (model?.step !== "downloading") {
    start.current = null;
    return null;
  }
  const now = Date.now();
  if (start.current?.id !== model.id) {
    start.current = { id: model.id, bytes: model.downloadedBytes, at: now };
  }
  const seconds = (now - start.current.at) / 1_000;
  const received = model.downloadedBytes - start.current.bytes;
  // The first seconds say little about the speed.
  if (seconds < 5 || received <= 0) return null;
  const minutes = (model.sizeBytes - model.downloadedBytes) / (received / seconds) / 60;
  return minutes < 90
    ? t("minutes", { count: Math.max(1, Math.round(minutes)) })
    : t("hours", { count: Math.round(minutes / 60) });
}

function describe(model: LocalModelView, state: LocalModelsState, time: string | null, t: Text) {
  const { name } = model;
  const size = formatSize(model.sizeBytes);
  const done = formatSize(model.downloadedBytes);
  switch (model.step) {
    case "downloading":
      return time
        ? t("downloadingTime", { name, done, size, time })
        : t("downloading", { name, done, size });
    case "checking":
      return t("checking", { name });
    case "starting":
      return t("starting", { name });
    case "paused":
      return t("paused", { name, done, size });
    case "ready":
      return t(state.selectedId === model.id ? "inUse" : "onDisk", { name });
    default:
      return t("offer", { name, size });
  }
}

interface LocalModelsProps {
  place: "welcome" | "settings";
  disabled?: boolean;
  /** Off where someone who already has an AI does not need to know that nothing fits. */
  showsProblems?: boolean;
}

export function LocalModels(props: LocalModelsProps) {
  return <LocalModelsView {...props} control={useLocalModels()} />;
}

/** One line with one button, on the first screen and in Settings; the rest is behind Options. */
export function LocalModelsView({
  place,
  disabled = false,
  showsProblems = true,
  control,
}: LocalModelsProps & { control: LocalModelsControl }) {
  const t = useText(localModels);
  const { state, error } = control;
  const focus = state && !state.unsupported ? modelInFocus(state) : null;
  const time = useTimeLeft(focus, t);
  const main = place === "welcome" ? "welcome-button" : "button-primary button-small";
  const other = place === "welcome" ? "onboarding-route-link" : "button-secondary button-small";

  const note = (text: ReactNode) =>
    showsProblems ? <p className="local-models-note">{text}</p> : null;
  if (!localModelsAvailable()) return note(t("desktopOnly"));
  if (!state) return control.hasFailed ? note(t("readFailed")) : null;
  if (state.unsupported) return note(state.unsupported);
  if (state.models.length === 0) return note(t("noneTested"));
  if (!focus) {
    return note(t("nothingFits", { memory: formatMemory(state.computer.memoryBytes) }));
  }

  const isSelected = focus.step === "ready" && state.selectedId === focus.id;
  const problem = error || focus.error;
  return (
    <div className="local-models" data-place={place}>
      {place === "settings" && <p className="local-models-note">{t("about")}</p>}
      <div className="local-models-row">
        <Laptop size={18} strokeWidth={1.5} aria-hidden="true" />
        <div className="local-models-text">
          <strong>{t("title")}</strong>
          <span>{describe(focus, state, time, t)}</span>
        </div>
        {focus.step === "downloading" && (
          <button type="button" className={other} onClick={() => control.pause(focus.id)}>
            {t("pause")}
          </button>
        )}
        {(isBusy(focus) || focus.step === "paused") && focus.step !== "starting" && (
          <button type="button" className={other} onClick={() => control.cancel(focus.id)}>
            {t("cancel")}
          </button>
        )}
        {isSelected ? (
          <span className="local-models-ready">
            <span aria-hidden="true">✓</span> {t("ready")}
          </span>
        ) : (
          !isBusy(focus) && (
            <button
              type="button"
              className={main}
              disabled={disabled}
              onClick={() => control.setUp(focus.id)}
            >
              {t(focus.step === "paused" ? "resume" : focus.step === "ready" ? "use" : "download")}
            </button>
          )
        )}
      </div>
      {(focus.step === "downloading" || focus.step === "paused") && (
        <progress
          aria-label={t("progress", { name: focus.name })}
          max={focus.sizeBytes}
          value={focus.downloadedBytes}
        />
      )}
      {place === "welcome" && isBusy(focus) && <p className="local-models-note">{t("goOn")}</p>}
      {problem && (
        <p className="local-models-problem" role="alert">
          {problem}
        </p>
      )}
      <details className="local-models-options">
        <summary>{t("options")}</summary>
        <ul>
          {state.models.map((model) => (
            <ModelOption
              key={model.id}
              model={model}
              state={state}
              buttonClass={other}
              disabled={disabled || state.models.some(isBusy)}
              onSetUp={() => control.setUp(model.id)}
              onRemove={() => control.remove(model.id)}
              t={t}
            />
          ))}
        </ul>
        {state.loadedId && (
          <p className="local-models-note">
            {t("inMemory", { minutes: LOCAL_MODEL_IDLE_MINUTES })}{" "}
            <button type="button" className={other} onClick={control.unload}>
              {t("unload")}
            </button>
          </p>
        )}
      </details>
    </div>
  );
}

function ModelOption({
  model,
  state,
  buttonClass,
  disabled,
  onSetUp,
  onRemove,
  t,
}: {
  model: LocalModelView;
  state: LocalModelsState;
  buttonClass: string;
  disabled: boolean;
  onSetUp: () => void;
  onRemove: () => void;
  t: Text;
}) {
  const { name, step } = model;
  const fits = model.contextTokens !== null;
  const memory = formatSize(model.memoryBytes);
  const isInUse = step === "ready" && state.selectedId === model.id;
  return (
    <li className="local-models-row">
      <div className="local-models-text">
        <strong>
          {name}
          {state.recommendedId === model.id && (
            <span className="local-models-tag">{t("recommended")}</span>
          )}
        </strong>
        <span>{model.summary}</span>
        <span>
          {fits
            ? t("facts", {
                maker: model.maker,
                size: formatSize(model.sizeBytes),
                memory,
                context: model.contextTokens!.toLocaleString(t.locale),
              })
            : t("tooLarge", { memory })}
        </span>
        <span className="local-models-links">
          <span>{t("passed", { passed: model.test.passed, total: model.test.total })}</span>
          <a href={model.licence.url} target="_blank" rel="noopener noreferrer">
            {model.licence.name}
          </a>
          <a href={model.sourceUrl} target="_blank" rel="noopener noreferrer">
            {t("source")}
          </a>
        </span>
      </div>
      {fits && !isInUse && !isBusy(model) && (
        <button
          type="button"
          className={buttonClass}
          disabled={disabled}
          aria-label={t(
            step === "paused" ? "resumeNamed" : step === "ready" ? "useNamed" : "downloadNamed",
            { name },
          )}
          onClick={onSetUp}
        >
          {t(step === "paused" ? "resume" : step === "ready" ? "use" : "download")}
        </button>
      )}
      {step === "ready" && (
        <button
          type="button"
          className={buttonClass}
          aria-label={t("removeNamed", { name })}
          onClick={onRemove}
        >
          {t("remove")}
        </button>
      )}
    </li>
  );
}
