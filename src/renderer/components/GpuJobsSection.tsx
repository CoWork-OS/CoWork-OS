import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Square } from "lucide-react";
import type { GpuJobReport } from "../../shared/gpu-machines";
import type { TaskEvent } from "../../shared/types";
import {
  applyGpuJobReport,
  deriveGpuJobs,
  formatGpuJobTime,
  gpuJobElapsedSeconds,
  gpuJobEvents,
  gpuJobsCostUsd,
  gpuJobStateLabel,
  type GpuJobView,
} from "../utils/gpu-jobs";
import { hasHostMethods } from "../host/browser-capabilities";
import "./gpu-jobs-section.css";

/** How often a machine is asked about a job that is still running. */
const REPORT_INTERVAL_MS = 30_000;

type JobReports = Record<string, GpuJobReport | "unreachable" | undefined>;

function tone(job: GpuJobView): string {
  if (job.state === "running") return "running";
  if (job.state === "finished") return "finished";
  return job.state === "stopped" ? "stopped" : "failed";
}

/** The task's jobs on GPU machines: what runs, for how long, and about what it costs. */
export function GpuJobsSection({
  taskId,
  events,
  expanded,
  toggleSection,
}: {
  taskId: string | undefined;
  events: readonly TaskEvent[];
  expanded: boolean;
  toggleSection: () => void;
}) {
  // The browser app cannot reach the machines: it shows what the task logged.
  const canAsk = hasHostMethods("getGpuJobStatus", "stopGpuJob");
  const [stored, setStored] = useState<{ taskId: string; events: TaskEvent[] } | null>(null);
  const [reports, setReports] = useState<JobReports>({});
  const [now, setNow] = useState(() => Date.now());
  const [stopping, setStopping] = useState<{ jobId: string; busy?: boolean; error?: string }>();

  // The panel holds a task's latest events only. A job can outlive hundreds of them.
  useEffect(() => {
    let current = true;
    setReports({});
    setStopping(undefined);
    if (taskId) {
      // The browser app has no access to GPU machines; its live events still show.
      Promise.resolve(window.electronAPI?.listTaskGpuJobEvents?.(taskId))
        .then((loaded) => current && setStored({ taskId, events: loaded ?? [] }))
        .catch(() => undefined);
    }
    return () => {
      current = false;
    };
  }, [taskId]);

  const jobs = useMemo(() => {
    const earlier = stored?.taskId === taskId ? (stored?.events ?? []) : [];
    const own = events.filter((event) => event.taskId === taskId);
    return deriveGpuJobs(gpuJobEvents([...earlier, ...own])).map((job) => {
      const report = reports[job.id];
      return applyGpuJobReport(job, report === "unreachable" ? undefined : report);
    });
  }, [events, reports, stored, taskId]);
  const runningIds = jobs
    .filter((job) => job.state === "running")
    .map((job) => job.id)
    .join(",");

  useEffect(() => {
    if (!runningIds) return;
    setNow(Date.now());
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(clock);
  }, [runningIds]);

  const readJob = useCallback(
    async (jobId: string, action: "getGpuJobStatus" | "stopGpuJob") => {
      if (!taskId) return;
      const report = await window.electronAPI[action]({ taskId, jobId });
      // Job ids are unique across tasks, so a late answer cannot land on another task's job.
      setReports((before) => ({ ...before, [jobId]: report }));
    },
    [taskId],
  );

  useEffect(() => {
    if (!canAsk || !runningIds || !expanded) return;
    let ended = false;
    let asking = false;
    // One at a time: an SSH server refuses many connections that arrive together.
    const ask = async () => {
      if (document.hidden || asking) return;
      asking = true;
      for (const jobId of runningIds.split(",")) {
        if (ended) break;
        await readJob(jobId, "getGpuJobStatus").catch(
          () => ended || setReports((before) => ({ ...before, [jobId]: "unreachable" })),
        );
      }
      asking = false;
    };
    void ask();
    const timer = setInterval(() => void ask(), REPORT_INTERVAL_MS);
    return () => {
      ended = true;
      clearInterval(timer);
    };
  }, [canAsk, expanded, readJob, runningIds]);

  if (jobs.length === 0) return null;
  const running = runningIds ? runningIds.split(",").length : 0;
  const cost = gpuJobsCostUsd(jobs, now);

  const stop = async (jobId: string) => {
    setStopping({ jobId, busy: true });
    try {
      await readJob(jobId, "stopGpuJob");
      setStopping(undefined);
    } catch {
      setStopping({
        jobId,
        error: "Could not reach the machine, so the job may still be running.",
      });
    }
  };

  return (
    <div className="right-panel-section cli-section gpu-jobs-section">
      <button
        type="button"
        className="cli-section-header"
        onClick={toggleSection}
        aria-expanded={expanded}
      >
        <span className="cli-section-prompt">&gt;</span>
        <span className="cli-section-title">
          <span className="terminal-only">GPU JOBS</span>
          <span className="modern-only">GPU jobs</span>
        </span>
        <span className="cli-active-context-badge">
          {running > 0 ? `${running} running` : jobs.length}
        </span>
        <span className="cli-section-toggle">
          <span className="terminal-only">{expanded ? "[-]" : "[+]"}</span>
          <span className="modern-only cli-section-chevron">
            <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
          </span>
        </span>
      </button>
      {expanded && (
        <div className="cli-section-content">
          <ul className="gpu-jobs-list">
            {jobs.map((job) => {
              const report = reports[job.id];
              const isRunning = job.state === "running";
              const time = formatGpuJobTime(gpuJobElapsedSeconds(job, now));
              const lastLine =
                isRunning && report && report !== "unreachable" ? report.lastLine : undefined;
              const asked = stopping?.jobId === job.id ? stopping : undefined;
              return (
                <li key={job.id} className="gpu-job" data-tone={tone(job)}>
                  <div className="gpu-job-head">
                    <span className="gpu-job-dot" aria-hidden="true" />
                    <span className="gpu-job-name" title={job.name}>
                      {job.name}
                    </span>
                    <span className="gpu-job-time">{time}</span>
                    {isRunning && canAsk && !asked ? (
                      <button
                        type="button"
                        className="gpu-job-stop"
                        aria-label={`Stop ${job.name}`}
                        title="Stop this job"
                        onClick={() => setStopping({ jobId: job.id })}
                      >
                        <Square size={11} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                  <div className="gpu-job-detail">
                    {gpuJobStateLabel(job.state)} on {job.machine}
                    {isRunning && job.limitSeconds !== undefined
                      ? `, limit ${formatGpuJobTime(job.limitSeconds)}`
                      : ""}
                  </div>
                  {isRunning && report === "unreachable" ? (
                    <div className="gpu-job-detail" role="status">
                      The machine is not answering. The job may still be running.
                    </div>
                  ) : null}
                  {lastLine ? (
                    <code className="gpu-job-line" title={lastLine}>
                      {lastLine}
                    </code>
                  ) : null}
                  {asked ? (
                    <div className="gpu-job-confirm">
                      <span role={asked.error ? "alert" : undefined}>
                        {asked.error ?? "Stop this job? Unsaved work on it is lost."}
                      </span>
                      <button
                        type="button"
                        className="button-small button-secondary"
                        disabled={asked.busy}
                        onClick={() => void stop(job.id)}
                      >
                        {asked.busy ? "Stopping…" : asked.error ? "Try again" : "Stop job"}
                      </button>
                      <button
                        type="button"
                        className="button-small button-secondary"
                        disabled={asked.busy}
                        onClick={() => setStopping(undefined)}
                      >
                        Keep running
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className="gpu-jobs-note">
            {cost === null
              ? ""
              : `${cost < 0.01 ? "Less than $0.01" : `About $${cost.toFixed(2)}`} of machine time for these jobs, at the hourly price you entered. `}
            The machine keeps costing money until you shut it down with your provider.
          </p>
        </div>
      )}
    </div>
  );
}
