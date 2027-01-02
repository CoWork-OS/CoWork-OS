import { ipcErrorMessage } from "../../utils/ipc-error-message";

const NOT_RESUMED = "It could not go on from here. Open its session to see why.";

/**
 * Resumes the turn that the app's end cut off, as the button in the agent's own session does: the
 * main process decides, and counts the click only from the app's own window. Answers with a
 * message when it did not go on.
 */
export async function resumeSeat(
  taskId: string,
  api: Pick<typeof window.electronAPI, "resumeTask" | "getTask"> = window.electronAPI,
): Promise<string | null> {
  try {
    await api.resumeTask(taskId);
    // The request also ends without an error when the session may not go on.
    return (await api.getTask(taskId))?.status === "interrupted" ? NOT_RESUMED : null;
  } catch (error) {
    return ipcErrorMessage(error);
  }
}
