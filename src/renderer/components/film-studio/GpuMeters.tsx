/**
 * What the cards of a machine do now: load, memory and temperature of each in one row of 22 px,
 * in two columns from five cards on, and the mean load of the last 60 readings as a line.
 * A reading a card does not give is "–" with a dashed track, never 0.
 */
import { memo, type CSSProperties } from "react";
import type { StudioGpuSample } from "../../../shared/studio";
import { formatLoad, UNKNOWN } from "./format";
import {
  describeLoad,
  gigabytes,
  HISTORY_POINTS,
  HOT_CELSIUS,
  loadPath,
  shortGpuName,
} from "./machine-model";
import { Meter } from "./primitives";

export const GpuMeters = memo(function GpuMeters({
  gpus,
  stale = false,
}: {
  gpus: readonly StudioGpuSample[];
  /** The machine does not answer: its cards are known, what they do is not. */
  stale?: boolean;
}) {
  if (gpus.length === 0) return null;
  const mixed = new Set(gpus.map((gpu) => gpu.name)).size > 1;
  return (
    <div className="fs-gpus" data-columns={gpus.length > 4 ? 2 : 1}>
      {(gpus.length > 4 ? [0, 1] : [0]).map((column) => (
        <div key={column} className="fs-gpu fs-gpu-head" aria-hidden="true">
          <span>Card</span>
          <span className="fs-gpu-reading">Load</span>
          <span className="fs-gpu-reading">Memory</span>
          <span>Temp.</span>
        </div>
      ))}
      {/* Two columns are read downward, so each holds the first or the second half. */}
      <ul
        aria-label="Cards"
        className="fs-gpu-rows"
        style={{ "--fs-gpu-rows": Math.ceil(gpus.length / 2) } as CSSProperties}
      >
        {gpus.map((gpu) => (
          <GpuRow key={gpu.index} gpu={gpu} stale={stale} named={mixed} />
        ))}
      </ul>
    </div>
  );
});

function GpuRow({ gpu, stale, named }: { gpu: StudioGpuSample; stale: boolean; named: boolean }) {
  const load = stale ? null : gpu.utilization;
  const total = gpu.memoryTotalMb > 0 ? gpu.memoryTotalMb : null;
  const used = stale || total === null ? null : gpu.memoryUsedMb;
  const temperature = stale ? null : gpu.temperatureC;
  const memory = `${used === null ? UNKNOWN : gigabytes(used)} / ${total === null ? UNKNOWN : gigabytes(total)} GB`;
  const name = shortGpuName(gpu.name);
  const power = !stale && gpu.powerW !== null ? `, ${Math.round(gpu.powerW)} W` : "";
  return (
    <li className="fs-gpu" title={`${name}${power}`}>
      <span className="fs-num">
        {gpu.index}
        {named && <span className="fs-gpu-name fs-truncate"> {name}</span>}
      </span>
      <span className="fs-gpu-reading">
        <Meter
          label={`Load of card ${gpu.index}`}
          value={load === null ? null : load / 100}
          text={formatLoad(load)}
        />
        <span className="fs-num">{formatLoad(load)}</span>
      </span>
      <span className="fs-gpu-reading" data-wide="true">
        <Meter
          label={`Memory of card ${gpu.index}`}
          value={used === null || total === null ? null : used / total}
          text={memory}
          tone="neutral"
        />
        <span className="fs-num">{memory}</span>
      </span>
      <span
        className="fs-num fs-gpu-heat"
        data-tone={temperature !== null && temperature >= HOT_CELSIUS ? "warning" : undefined}
        title={
          temperature !== null && temperature >= HOT_CELSIUS
            ? "Hot: the card may slow itself down"
            : undefined
        }
      >
        {temperature === null ? UNKNOWN : `${Math.round(temperature)} °C`}
      </span>
    </li>
  );
}

/** The mean load of all cards, newest reading at the right. A gap is a missing reading. */
export const LoadLine = memo(function LoadLine({
  history,
}: {
  history: ReadonlyArray<number | null>;
}) {
  return (
    <svg
      className="fs-load-line"
      viewBox={`0 0 ${HISTORY_POINTS - 1} 100`}
      preserveAspectRatio="none"
      role="img"
      aria-label={describeLoad(history)}
    >
      <title>{describeLoad(history)}</title>
      <path d={loadPath(history)} vectorEffect="non-scaling-stroke" />
    </svg>
  );
});
