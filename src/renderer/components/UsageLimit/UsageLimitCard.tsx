import { useEffect, useState } from "react";
import {
  formatLimitTime,
  formatWait,
  limitHasReset,
  planName,
} from "../../../shared/usage-limit-text";
import {
  CHATGPT_PLAN,
  CONTINUE_AFTER_LIMIT,
  type UsageLimitState,
  type UsageLimitWait,
} from "../../../shared/usage-limit-wait";
import { setUsageLimits, useUsageLimits } from "../../state/usage-limit-store";
import { plainError } from "../PullRequestFollowUp/PullRequestWatchControl";
import { NoticeActions, NoticeMessage } from "../TaskNotice/TaskNotice";
import "./usage-limit.css";

const MANAGE_CHATGPT_USAGE = "https://chatgpt.com/settings/usage";
const HOUR_MS = 60 * 60_000;

function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** Times a person can pick when the provider doesn't say when its limit resets. */
export function laterChoices(now: number): { label: string; at: number }[] {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return [
    { label: "In 1 hour", at: now + HOUR_MS },
    { label: "In 5 hours", at: now + 5 * HOUR_MS },
    {
      label: `Tomorrow at ${formatLimitTime(tomorrow.getTime(), tomorrow.getTime())}`,
      at: tomorrow.getTime(),
    },
  ];
}

const ENDED: Record<NonNullable<UsageLimitWait["problem"]>, string> = {
  still_limited: "CoWork OS continued this session, and it was refused again.",
  not_sent: "CoWork OS tried to continue this session, but it didn't take the message.",
  too_late: "CoWork OS wasn't running when the wait ended, so it didn't continue this session.",
  reminded: "This session stopped before it was finished.",
  stopped: "You stopped this session, so CoWork OS didn't continue it.",
};

/** What the card says. Every line follows from the wait; nothing here is a guess. */
export function describeUsageLimitCard(
  wait: UsageLimitWait,
  now: number,
  options: { askable: boolean; switchedTo?: string },
): { title: string; detail: string } {
  const plan = planName(wait.provider);
  const { next, problem, resetsAt } = wait;
  if (options.switchedTo)
    return {
      title: `This session now uses ${options.switchedTo}`,
      detail: `It stopped at the ${plan} usage limit before it was finished.`,
    };
  if (next) {
    const soon = next.at <= now;
    const at = soon ? "in a moment" : `at ${formatLimitTime(next.at, now)}`;
    const inTime = soon ? "" : ` in ${formatWait(next.at - now)}`;
    return next.how === "continue"
      ? {
          title: `Continues ${at}`,
          detail: `The ${plan} usage limit is reached. This session goes on by itself${inTime}, while CoWork OS is open.`,
        }
      : {
          title: `Reminder ${at}`,
          detail: `The ${plan} usage limit is reached. This session only takes messages from you, so CoWork OS tells you when to go on.`,
        };
  }
  if (problem === "still_limited")
    return {
      title: `Still at the ${plan} usage limit`,
      detail: `${ENDED[problem]}${
        resetsAt !== undefined && resetsAt > now
          ? ` The provider says it resets at ${formatLimitTime(resetsAt, now)}.`
          : ""
      }`,
    };
  if (limitHasReset(wait, now))
    return {
      title: `The ${plan} usage limit has reset`,
      detail: problem ? ENDED[problem] : "This session stopped before it was finished.",
    };
  if (problem) return { title: "The wait is over", detail: ENDED[problem] };
  return {
    title: `${plan} usage limit reached`,
    detail:
      resetsAt === undefined
        ? "This session stopped before it was finished. The provider didn't say when the limit resets."
        : `This session stopped before it was finished. The limit resets at ${formatLimitTime(resetsAt, now)}, in ${formatWait(resetsAt - now)}.`,
  };
}

/**
 * In place of an error: a session that stopped at a plan's usage limit isn't broken. It can go
 * on after the reset, at a time the person picks, or right away with another model.
 */
export function UsageLimitCard({
  wait,
  askable,
  switchedTo,
  onChooseModel,
  onContinueWith,
}: {
  wait: UsageLimitWait;
  /** False when the session's agent only takes messages the person sends. */
  askable: boolean;
  /** The model's name, once the person moved the session to another one. */
  switchedTo?: string;
  /** Opens this session's model picker; missing when it has none. */
  onChooseModel?: () => void;
  /**
   * Opens the review that continues this work with another agent or model. For sessions in the
   * person's own program, which have no picker of CoWork's models here.
   */
  onContinueWith?: () => void;
}) {
  const now = useNow();
  const { always } = useUsageLimits();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const api = window.electronAPI;
  const { taskId, next, resetsAt } = wait;
  const { title, detail } = describeUsageLimitCard(wait, now, { askable, switchedTo });

  const run = (change: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setError("");
    void Promise.resolve()
      .then(change)
      .catch((reason: unknown) => setError(plainError(reason, fallback)))
      .finally(() => setBusy(false));
  };
  const update = (change: () => Promise<UsageLimitState>, fallback: string) =>
    run(async () => setUsageLimits(await change()), fallback);
  const waitUntil = (at?: number) =>
    update(() => api.waitForUsageLimit(taskId, at), "Couldn't set this up.");
  const goOn = () =>
    run(() => api.sendMessage(taskId, CONTINUE_AFTER_LIMIT), "Couldn't continue the session.");

  const resetAhead = resetsAt !== undefined && resetsAt > now;
  const canGoOnNow =
    Boolean(switchedTo) ||
    (!next && !resetAhead && (resetsAt !== undefined || Boolean(wait.problem)));

  return (
    <NoticeMessage label="Usage limit" title={title} detail={detail} role="status">
      <NoticeActions>
        {canGoOnNow && (
          <button type="button" className="notice-btn primary" disabled={busy} onClick={goOn}>
            {switchedTo ? "Continue now" : "Continue"}
          </button>
        )}
        {onContinueWith && !switchedTo && (
          <button
            type="button"
            className={canGoOnNow || next ? "notice-btn" : "notice-btn primary"}
            disabled={busy}
            onClick={onContinueWith}
          >
            Continue with…
          </button>
        )}
        {!next && !switchedTo && resetAhead && (
          <button
            type="button"
            className={onContinueWith ? "notice-btn" : "notice-btn primary"}
            disabled={busy}
            onClick={() => waitUntil()}
          >
            {askable ? "Continue when it resets" : "Remind me when it resets"}
          </button>
        )}
        {!next && !switchedTo && !resetAhead && (resetsAt === undefined || wait.problem) && (
          <select
            className="notice-btn usage-limit-later"
            aria-label={askable ? "Continue later" : "Remind me later"}
            disabled={busy}
            value=""
            onChange={(event) => waitUntil(Number(event.target.value))}
          >
            <option value="" disabled>
              {askable ? "Continue later…" : "Remind me later…"}
            </option>
            {laterChoices(now).map((choice) => (
              <option key={choice.label} value={choice.at}>
                {choice.label}
              </option>
            ))}
          </select>
        )}
        {onChooseModel && (
          <button type="button" className="notice-btn" disabled={busy} onClick={onChooseModel}>
            {switchedTo ? "Change model" : "Choose another model"}
          </button>
        )}
        {!next && wait.provider === CHATGPT_PLAN && resetsAt === undefined && (
          <button
            type="button"
            className="notice-btn"
            onClick={() => void api.openExternal(MANAGE_CHATGPT_USAGE)}
          >
            Manage usage
          </button>
        )}
        {next && !switchedTo && (
          <button type="button" className="notice-btn" disabled={busy} onClick={goOn}>
            Try now
          </button>
        )}
        {next && (
          <button
            type="button"
            className="notice-btn"
            disabled={busy}
            onClick={() => update(() => api.cancelUsageLimitWait(taskId), "Couldn't cancel this.")}
          >
            {next.how === "continue" ? "Don't continue" : "Don't remind me"}
          </button>
        )}
      </NoticeActions>
      {next?.how === "continue" && !switchedTo && (
        <label className="usage-limit-always">
          <input
            type="checkbox"
            checked={always}
            disabled={busy}
            onChange={(event) => {
              const on = event.target.checked;
              update(() => api.setAlwaysContinueAfterLimit(on), "Couldn't save this.");
            }}
          />
          Do this for every session
        </label>
      )}
      {error && (
        <div className="notice-reason" role="alert">
          {error}
        </div>
      )}
    </NoticeMessage>
  );
}
