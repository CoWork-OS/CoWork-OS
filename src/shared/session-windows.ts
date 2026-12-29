/** Channels for a session shown in its own window. */
export const SESSION_WINDOW_CHANNELS = {
  OPEN: "sessionWindow:open",
  LIST: "sessionWindow:list",
  RETURN: "sessionWindow:return",
  SHOW_IN_MAIN: "sessionWindow:showInMain",
  TAKE_TARGET: "sessionWindow:takeTarget",
  CLOSE_ANSWER: "sessionWindow:closeAnswer",
  CHANGED: "sessionWindow:changed",
  APPEARANCE_CHANGED: "sessionWindow:appearanceChanged",
  CLOSE_REQUESTED: "sessionWindow:closeRequested",
  MAIN_TARGET: "sessionWindow:mainTarget",
} as const;

/** The query parameter that tells the page it shows one session. */
export const SESSION_WINDOW_PARAM = "sessionWindow";

/** What the main window shows for a session window: a session, or a screen of the app. */
export interface MainWindowTarget {
  taskId?: string;
  view?: string;
  /** The page of Settings, as JSON, just as the app keeps it. */
  settings?: string;
}

export interface SessionWindowsApi {
  /** Opens the session's own window, or brings it forward when it is already open. */
  open: (taskId: string) => Promise<void>;
  /** The sessions that have their own window now. */
  list: () => Promise<string[]>;
  /** Closes the session's window so the main one can show it. False when it stayed open. */
  returnToMain: (taskId: string) => Promise<boolean>;
  showInMain: (target: MainWindowTarget) => Promise<void>;
  /** What a session window asked for while the main window was closed. Given once. */
  takeTarget: () => Promise<MainWindowTarget | null>;
  answerClose: (close: boolean) => Promise<void>;
  onChanged: (listener: (taskIds: string[]) => void) => () => void;
  /** The look was changed in Settings, which only the main window shows. */
  onAppearanceChanged: (listener: () => void) => () => void;
  onCloseRequested: (listener: () => void) => () => void;
  onMainTarget: (listener: (target: MainWindowTarget) => void) => () => void;
}
