/** The paired computer the open session runs on. */
export interface RemoteSessionView {
  deviceId: string;
  deviceName: string;
  /** It can't be reached now, so the chat shows its last known state. */
  offline?: boolean;
  /** Something waits that only that computer can show or answer. */
  answerElsewhere?: boolean;
}
