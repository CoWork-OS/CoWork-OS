import { GitBranch, Monitor, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { DraftCheckout } from "../../../shared/draft-checkout";
import type { DraftModel, DraftProgram } from "../../../shared/draft-model";
import { comparisonProgramPicker, programLabel, type ProgramOffers } from "./comparison-programs";
import type { GuardrailSettings } from "../../../shared/types";
import { useThreadModelSelection } from "../../hooks/useThreadModelSelection";
import { ModelDropdown, type ModelDropdownProps } from "./ModelDropdown";
import { providerAccess } from "./ProviderCapacity";
import { getModelAccessDescriptor } from "../../../shared/model-access";
import { useShortcutKeys } from "../CommandMenu/keyboard-shortcuts";
import { ExistingEdits, SUBFOLDER_SCOPE } from "./ExistingEdits";
import { comparisonCheckout, type RepositoryPreview } from "./repository-launch";
import "./repository-launch.css";

interface RepositoryLaunchProps {
  preview: RepositoryPreview;
  folderPicker?: React.ReactNode;
  shortcuts?: {
    mac: boolean;
    models: () => void;
    checkoutRef: React.RefObject<HTMLSelectElement | null>;
    returnToPrompt: () => void;
  };
  manualCheck?: boolean;
  offers?: ProgramOffers;
  firstProgram?: DraftProgram;
  project: string;
  busy: boolean;
  problem?: string;
  access: string;
  firstModel: DraftModel;
  models: ModelDropdownProps["models"];
  providers?: ModelDropdownProps["providers"];
  onOpenSettings?: ModelDropdownProps["onOpenSettings"];
  onCheckout: (checkout: DraftCheckout) => void;
  onRefresh: () => void;
  onSubmit: () => void;
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function comparisonBudget(
  settings?: Pick<GuardrailSettings, "costBudgetEnabled" | "maxCostPerTask"> | null,
): string {
  if (!settings || !Number.isFinite(settings.maxCostPerTask)) return "Budget unavailable";
  if (!settings.costBudgetEnabled) return "No task cost limit";
  return `${dollars.format(settings.maxCostPerTask)} budget per run`;
}

function LaunchBudget({
  first,
  second,
  third,
}: {
  first: DraftModel;
  second?: DraftModel;
  third?: boolean;
}) {
  const [budget, setBudget] = useState("Checking budget…");
  const [estimate, setEstimate] = useState<string>();
  useEffect(() => {
    let active = true;
    const api = window.electronAPI;
    void Promise.resolve(api?.getGuardrailSettings?.())
      .then((settings) => {
        if (active) setBudget(comparisonBudget(settings));
      })
      .catch(() => {
        if (active) setBudget("Budget unavailable");
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setEstimate(undefined);
    const getEstimate = window.electronAPI?.getTaskCostEstimate;
    if (!getEstimate) return;
    void Promise.all([
      getEstimate(first.modelKey, first.providerType),
      second && getEstimate(second.modelKey, second.providerType),
    ])
      .then(([a, b]) => {
        if (!active || !a?.sampleSize || (second && !b?.sampleSize)) return;
        const total = a.medianCost * (third ? 2 : 1) + (b?.medianCost ?? 0);
        if (Number.isFinite(total) && total > 0)
          setEstimate(`About ${dollars.format(total)}${second ? " total" : ""} based on past runs`);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [first.modelKey, first.providerType, second?.modelKey, second?.providerType, third]);
  return (
    <span>
      {third ? "3 runs · C repeats A · " : second ? "2 runs · " : ""}
      {budget} · {estimate ?? "Cost unknown"}
    </span>
  );
}

type ComparisonProps = Pick<
  RepositoryLaunchProps,
  | "preview"
  | "firstModel"
  | "firstProgram"
  | "offers"
  | "models"
  | "providers"
  | "onOpenSettings"
  | "onCheckout"
  | "busy"
  | "manualCheck"
  | "shortcuts"
>;

export function LaunchSummary({
  firstModel,
  firstProgram,
  offers,
  manualCheck,
  models,
  preview,
  providers,
  shortcuts,
}: ComparisonProps) {
  const second =
    preview.checkout.mode === "compare" ? (preview.checkout.alternative ?? firstModel) : undefined;
  const source = (choice: DraftModel) =>
    providers?.find((entry) => entry.type === choice.providerType)?.name ??
    getModelAccessDescriptor(choice.providerType).name;
  const disconnected =
    providers?.length &&
    !providers.some((entry) => entry.configured && entry.type === firstModel.providerType);
  const access = providerAccess(
    firstModel.providerType,
    models.find((info) => info.key === firstModel.modelKey),
  );
  const modelKeys = useShortcutKeys("repository-model", shortcuts?.mac === true);
  const checkoutKeys = useShortcutKeys("repository-checkout", shortcuts?.mac === true);
  const secondProgram = second && preview.checkout.alternativeProgram;
  const programPair = Boolean(second && (firstProgram || secondProgram));
  const nativeOnly = firstProgram ? preview.checkout.alternative : firstModel;
  const manual = firstProgram && secondProgram ? "both approaches" : firstProgram ? "A" : "B";
  return (
    <div className="repository-summary">
      <span className="repository-runtime">
        {programPair ? (
          <>
            <span>
              2 runs · A · {firstProgram ? programLabel(firstProgram, offers) : source(firstModel)}
              {" / "}B ·{" "}
              {secondProgram
                ? programLabel(secondProgram, offers)
                : preview.checkout.alternative
                  ? source(preview.checkout.alternative)
                  : "Choose source"}
            </span>
            <span className="repository-program-billing">
              Installed programs use their own accounts. Costs unknown. Run checks for {manual} in
              Branch review.
            </span>
            {nativeOnly && (
              <span>
                {firstProgram ? "B" : "A"} · <LaunchBudget first={nativeOnly} />
              </span>
            )}
          </>
        ) : manualCheck ? (
          "Installed program · Uses its own account · Cost unknown"
        ) : disconnected ? (
          "Connect a model to start."
        ) : (
          <>
            <span title={access.detail}>
              {second && second.providerType !== firstModel.providerType
                ? `A · ${source(firstModel)}  /  B · ${source(second)}`
                : `${source(firstModel)} · ${access.label}`}
            </span>
            {" · "}
            <LaunchBudget
              first={firstModel}
              second={second}
              third={preview.checkout.variants === 3}
            />
          </>
        )}
      </span>
      {shortcuts && (
        <div className="repository-shortcuts" aria-label="While typing in the prompt">
          <button type="button" onClick={shortcuts.models} aria-keyshortcuts={modelKeys.ariaKeys}>
            Models <kbd>{modelKeys.keys}</kbd>
          </button>
          <button
            type="button"
            onClick={() => shortcuts.checkoutRef.current?.focus()}
            aria-keyshortcuts={checkoutKeys.ariaKeys}
          >
            Checkout <kbd>{checkoutKeys.keys}</kbd>
          </button>
        </div>
      )}
    </div>
  );
}

export function ApproachB({
  preview,
  firstModel,
  firstProgram,
  offers,
  models,
  providers,
  onOpenSettings,
  onCheckout,
  busy,
}: ComparisonProps) {
  const { checkout } = preview;
  const second = useThreadModelSelection({
    task: undefined,
    globalModel: firstModel.modelKey,
    globalProvider: firstModel.providerType,
    globalReasoningEffort: firstModel.reasoningEffort,
    globalModels: models,
    globalProviders: providers,
    draft: checkout.alternative,
  });
  const programPicker = comparisonProgramPicker(
    offers,
    checkout.alternativeProgram,
    (program) => {
      if (!busy)
        onCheckout({
          ...checkout,
          alternative: program ? undefined : firstModel,
          alternativeProgram: program,
        });
    },
    onOpenSettings,
  );
  const missing = checkout.alternativeProgram
    ? !programPicker.claudeCode?.chosen && !programPicker.agents?.chosen
    : firstProgram && !checkout.alternative;
  return (
    <div className="repository-approach">
      <span>Approach B</span>
      <ModelDropdown
        {...programPicker}
        needsChoice={Boolean(missing)}
        repositoryDraft
        scopeLabel="Approach B"
        models={second.models}
        selectedModel={second.modelKey}
        selectedProvider={second.providerType}
        selectedReasoningEffort={second.reasoningEffort}
        providers={providers}
        onModelChange={(selection) => {
          if (!busy)
            onCheckout({
              ...checkout,
              alternativeProgram: undefined,
              alternative: {
                ...selection,
                providerType: selection.providerType ?? second.providerType,
              },
            });
        }}
        onOpenSettings={onOpenSettings}
        variant="label"
        align="left"
      />
    </div>
  );
}

export function RepositoryLaunchControls(props: RepositoryLaunchProps) {
  const { preview, project, busy, problem, access, onCheckout, onRefresh, onSubmit } = props;
  const { info, checkout, commit } = preview;
  const compare = checkout.mode === "compare";
  const isolated = checkout.mode !== "local";
  const branch = info?.currentBranch || "HEAD";
  const dirty = info?.dirtyFiles;
  const change = (patch: Partial<DraftCheckout>) => onCheckout({ ...checkout, ...patch });
  return (
    <section className="repository-launch" aria-label="Repository launch">
      <div className="repository-line">
        <span className="repository-project" title={project}>
          <Monitor size={14} aria-hidden />
          This computer
        </span>
        {props.folderPicker}
        <span className="repository-head" title={`${project} · ${branch}`}>
          <GitBranch size={14} aria-hidden />
          <span>{branch}</span>
        </span>
        <ExistingEdits
          workspaceId={preview.workspaceId}
          branch={branch}
          count={dirty}
          isolated={isolated}
          refresh={onRefresh}
        />
        <button
          type="button"
          className="repository-refresh"
          onClick={onRefresh}
          disabled={busy}
          aria-label="Refresh repository"
          title="Refresh repository"
        >
          <RefreshCw size={13} aria-hidden />
        </button>
        <select
          ref={props.shortcuts?.checkoutRef}
          className="repository-location"
          onKeyDown={(event) => {
            if (event.key === "Escape") props.shortcuts?.returnToPrompt();
          }}
          value={checkout.mode}
          disabled={busy}
          aria-label="Repository checkout"
          onChange={(event) => {
            const mode = event.currentTarget.value as DraftCheckout["mode"];
            if (mode === "compare")
              onCheckout(
                comparisonCheckout(checkout, props.firstModel, props.firstProgram, props.providers),
              );
            else change({ mode });
          }}
        >
          <option value="local">Local checkout</option>
          <option value="worktree" disabled={!info?.available}>
            Isolated branch
          </option>
          <option value="compare" disabled={!info?.available}>
            Compare 2 approaches
          </option>
        </select>
      </div>
      {info?.isSubfolder && <span>{SUBFOLDER_SCOPE}</span>}
      {!isolated && <span className="repository-access">{access}</span>}
      {isolated && (
        <div className="repository-options">
          {info?.available && (
            <div className="repository-line">
              <label className="repository-base">
                Start from
                <select
                  aria-label="Starting branch"
                  value={checkout.branch ?? ""}
                  disabled={busy}
                  onChange={(event) => change({ branch: event.currentTarget.value || undefined })}
                >
                  <option value="">Current checkout ({branch})</option>
                  {checkout.branch && !info.branches.includes(checkout.branch) && (
                    <option value={checkout.branch} disabled>
                      {checkout.branch} (unavailable)
                    </option>
                  )}
                  {info.branches.map((name) => (
                    <option key={name} value={name} disabled={name.length > 250}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {commit && (
                <code title={commit} aria-label={`Starting commit ${commit}`}>
                  {commit.slice(0, 8)}
                </code>
              )}
              <span>Uncommitted edits stay local.</span>
            </div>
          )}
          <div className="repository-pair">
            {compare && <ApproachB {...props} />}
            {!compare && (
              <label htmlFor="repository-check">
                {props.manualCheck ? "Check in Branch review" : "Check before finishing"}
              </label>
            )}
            <input
              id="repository-check"
              aria-label={
                compare
                  ? "Check command for both approaches"
                  : props.manualCheck
                    ? "Manual check command for Branch review"
                    : "Check command for this branch"
              }
              type="text"
              required={compare}
              spellCheck={false}
              maxLength={500}
              placeholder={compare ? "Check both, e.g. npm test" : "Optional, e.g. npm test"}
              disabled={busy}
              value={checkout.check ?? ""}
              onChange={(event) => change({ check: event.currentTarget.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && !busy) {
                  event.preventDefault();
                  onSubmit();
                }
              }}
            />
          </div>
          {!compare && props.manualCheck && (
            <span>
              Installed programs leave this check for you. After the run, open Branch review and
              select Run checks.
            </span>
          )}
          <span>{access}</span>
          {problem && (
            <span className="repository-problem" role="status">
              {problem}
            </span>
          )}
        </div>
      )}
      <LaunchSummary {...props} />
    </section>
  );
}
