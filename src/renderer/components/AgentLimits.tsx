/** The plan limits an added agent reported: in its card in Settings, and as a ring in its session. */
import { useCallback, useRef, useState } from "react";
import type { PlanLimits } from "../../shared/connected-agents";
import {
  formatLimitAge,
  formatLimitTime,
  summarizeClaudeCodeLimits,
} from "../claude-code/limits-text";
import { useDismissable } from "./calm/useDismissable";
import { LimitRingButton, LimitRows, useCurrentLimits } from "./ClaudeCodeLimits";

interface Props {
  name: string;
  limits: PlanLimits;
}

export function AgentLimits({ name, limits }: Props) {
  // They come by themselves with every message, so nothing is asked for here.
  const now = useCurrentLimits(limits, false);
  const { checkedAt } = limits;
  return (
    <div className="claude-code-limits">
      <h4>Plan limits</h4>
      <LimitRows limits={limits} now={now} />
      <p className="settings-description">
        {name} reported them
        {checkedAt
          ? ` ${formatLimitAge(checkedAt, now)}, at ${formatLimitTime(checkedAt, now)}`
          : ""}
        . They are updated with every message, and cover all your use, also outside CoWork OS.
      </p>
    </div>
  );
}

export function AgentLimitRing({ name, limits }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(ref, open, close);
  const now = useCurrentLimits(limits, false);
  const summary = summarizeClaudeCodeLimits(limits, now);
  if (!summary) return null;
  return (
    <div className="claude-code-popover-wrap" ref={ref}>
      <LimitRingButton summary={summary} open={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="claude-code-popover right" role="dialog" aria-label={`${name} plan limits`}>
          <AgentLimits name={name} limits={limits} />
        </div>
      )}
    </div>
  );
}
