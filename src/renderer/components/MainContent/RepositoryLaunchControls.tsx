import { useEffect, useState } from "react";
import type { DraftCheckout } from "../../../shared/draft-checkout";
import type { DraftModel, DraftProgram } from "../../../shared/draft-model";
import { comparisonProgramPicker, programLabel, type ProgramOffers } from "./comparison-programs";
import { joinNames } from "../../../shared/project-repositories";
import type {
  GuardrailSettings,
  WorktreeRepositoryStart,
  WorktreeWorkspaceInfo,
} from "../../../shared/types";
import { useThreadModelSelection } from "../../hooks/useThreadModelSelection";
import { ModelDropdown, type ModelDropdownProps } from "./ModelDropdown";
import { getModelAccessDescriptor } from "../../../shared/model-access";
import { SUBFOLDER_SCOPE } from "./ExistingEdits";
import { existingEditCount } from "./LaunchLine";
import { LaunchMenu } from "./LaunchMenu";
import type { RepositoryPreview } from "./repository-launch";
import "./repository-launch.css";

interface ComparisonProps {
  preview: RepositoryPreview;
  offers?: ProgramOffers;
  firstProgram?: DraftProgram;
  firstModel: DraftModel;
  models: ModelDropdownProps["models"];
  providers?: ModelDropdownProps["providers"];
  onOpenSettings?: ModelDropdownProps["onOpenSettings"];
  onCheckout: (checkout: DraftCheckout) => void;
  busy: boolean;
}

interface LaunchOptionsProps extends ComparisonProps {
  /** An installed program runs the branch, so the check waits for the person. */
  manualCheck?: boolean;
  /** Off where the branch is checked by other means, such as on a fresh computer. */
  offerCheck?: boolean;
  /** Home needs one check for a comparison; in Build it is optional. */
  checkRequired?: boolean;
  /** Build can start three versions of the same request. */
  offerThirdRun?: boolean;
  /** What stops this launch; shown in place of the commit line. */
  problem?: string;
  /** Installed programs that run with more access than the session's profile say so here. */
  access?: string;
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

/** What a comparison costs: two or three runs instead of one. */
function ComparisonCost({ firstModel, firstProgram, offers, preview, providers }: ComparisonProps) {
  const { checkout } = preview;
  const source = (choice: DraftModel) =>
    providers?.find((entry) => entry.type === choice.providerType)?.name ??
    getModelAccessDescriptor(choice.providerType).name;
  const secondProgram = checkout.alternativeProgram;
  if (!firstProgram && !secondProgram) {
    const second = checkout.alternative ?? firstModel;
    return (
      <span className="repository-note">
        {second.providerType !== firstModel.providerType &&
          `A · ${source(firstModel)}  /  B · ${source(second)} · `}
        <LaunchBudget first={firstModel} second={second} third={checkout.variants === 3} />
      </span>
    );
  }
  const nativeOnly = firstProgram ? checkout.alternative : firstModel;
  const manual = firstProgram && secondProgram ? "both approaches" : firstProgram ? "A" : "B";
  return (
    <>
      <span className="repository-note">
        2 runs · A · {firstProgram ? programLabel(firstProgram, offers) : source(firstModel)}
        {" / "}B ·{" "}
        {secondProgram
          ? programLabel(secondProgram, offers)
          : checkout.alternative
            ? source(checkout.alternative)
            : "Choose source"}
      </span>
      <span className="repository-note repository-program-billing">
        Installed programs use their own accounts. Costs unknown. Run checks for {manual} in Branch
        review.
      </span>
      {nativeOnly && (
        <span className="repository-note">
          {firstProgram ? "B" : "A"} · <LaunchBudget first={nativeOnly} />
        </span>
      )}
    </>
  );
}

function ApproachB({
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

/** Where a session in several repositories starts, and which ones it goes without. */
export function startNote(
  repositories: readonly WorktreeRepositoryStart[],
  info?: WorktreeWorkspaceInfo,
): string {
  const [first] = repositories;
  const together = repositories.every((item) => item.branch === first.branch);
  const names = together
    ? `${joinNames(repositories.map((item) => item.path))}, from ${first.branch}`
    : joinNames(repositories.map((item) => `${item.path} (from ${item.branch})`));
  const leftOut = info?.leftOut?.map((item) => `${item.path} (${item.reason})`) ?? [];
  return [
    `Starts a branch in ${names}.`,
    leftOut.length ? `Left out: ${leftOut.join(", ")}.` : "",
    info && existingEditCount(info) ? "Your existing edits stay in the folder." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * What a new branch or a comparison still needs: a check to run, the second model and where it
 * starts. Work in the folder itself needs none of it, so this shows only for the other places.
 */
export function LaunchOptions(props: LaunchOptionsProps) {
  const { preview, busy, problem, access, manualCheck, checkRequired, onCheckout } = props;
  const { offerCheck = true } = props;
  const { info, checkout, commit, repositories } = preview;
  // Git actions reach the whole repository, so a subfolder says so wherever the work goes.
  const scope = info?.isSubfolder && <span className="repository-note">{SUBFOLDER_SCOPE}</span>;
  if (checkout.mode === "local")
    return scope ? <div className="repository-launch">{scope}</div> : null;
  const compare = checkout.mode === "compare";
  const change = (patch: Partial<DraftCheckout>) => onCheckout({ ...checkout, ...patch });
  return (
    <section className="repository-launch" aria-label="Branch options">
      <div className="repository-pair">
        {compare && <ApproachB {...props} />}
        {/* Three chosen versions keep their menu: some pairs of programs allow only two. */}
        {compare && (props.offerThirdRun || checkout.variants === 3) && (
          <LaunchMenu
            name="Number of versions"
            label={checkout.variants === 3 ? "3 versions" : "2 versions"}
            groups={[
              {
                value: String(checkout.variants ?? 2),
                choices: [
                  { value: "2", label: "2 versions" },
                  { value: "3", label: "3 versions", detail: "The third repeats approach A" },
                ],
                onSelect: (value) => change({ variants: value === "3" ? 3 : 2 }),
              },
            ]}
            disabled={busy}
          />
        )}
        {offerCheck && (
          <label className="repository-check">
            <span>
              {manualCheck
                ? "Check in Branch review"
                : compare
                  ? "Check"
                  : "Check before finishing"}
            </span>
            <input
              aria-label={
                compare
                  ? `Check command for ${checkout.variants === 3 ? "all versions" : "both approaches"}`
                  : manualCheck
                    ? "Manual check command for Branch review"
                    : "Check command for this branch"
              }
              type="text"
              required={compare && checkRequired}
              spellCheck={false}
              maxLength={500}
              placeholder={compare && checkRequired ? "e.g. npm test" : "Optional, e.g. npm test"}
              disabled={busy}
              value={checkout.check ?? ""}
              onChange={(event) => change({ check: event.currentTarget.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && !busy) {
                  event.preventDefault();
                  props.onSubmit();
                }
              }}
            />
          </label>
        )}
      </div>
      {compare && <ComparisonCost {...props} />}
      {!compare && manualCheck && offerCheck && (
        <span className="repository-note">
          Installed programs leave this check for you. After the run, open Branch review and select
          Run checks.
        </span>
      )}
      {access && <span className="repository-note">{access}</span>}
      {problem ? (
        <span className="repository-note repository-problem" role="status">
          {problem}{" "}
          {preview.error && (
            <button type="button" onClick={props.onRefresh} disabled={busy}>
              Refresh
            </button>
          )}
        </span>
      ) : repositories ? (
        <span className="repository-note">{startNote(repositories, info)}</span>
      ) : (
        commit && (
          <span className="repository-note">
            {!compare ? "Starts" : checkout.variants === 3 ? "All start" : "Both start"} at{" "}
            <code title={commit} aria-label={`Starting commit ${commit}`}>
              {commit.slice(0, 8)}
            </code>
            .{info?.dirtyFiles ? " Your existing edits stay in the folder." : ""}
          </span>
        )
      )}
      {scope}
    </section>
  );
}
