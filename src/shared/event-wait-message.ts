/**
 * What the app tells a parked task when its wait ends. The agent needs the event's fields; the
 * person, who did not write this, should not read them as a message of theirs.
 */
export const eventArrivedText = (source: string) =>
  `The ${source} event you were waiting for arrived.`;
export const eventMissedText = (source: string) =>
  `No matching ${source} event arrived before the wait timed out`;

const EVENT_WAIT_MESSAGE =
  /^(?:The \S+ event you were waiting for arrived\.|No matching \S+ event arrived before the wait timed out)/;

export function isEventWaitMessage(message: string): boolean {
  return EVENT_WAIT_MESSAGE.test(message);
}
