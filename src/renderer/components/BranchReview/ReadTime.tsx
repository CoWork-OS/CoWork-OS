/** When the branches were last read. Shown to the minute, because the list refreshes every few
 * seconds and a running clock draws the eye. The full time is in the tooltip. */
export function ReadTime({ at }: { at: number }) {
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()}>
      {" "}
      · As of {date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
    </time>
  );
}
