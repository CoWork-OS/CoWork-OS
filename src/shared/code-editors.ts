export const CODE_EDITOR_CHANNELS = {
  LIST: "code-editor:list",
  CHOOSE: "code-editor:choose",
  OPEN: "code-editor:open",
} as const;

export interface CodeEditor {
  id: string;
  name: string;
}

export interface CodeEditorState {
  /** Editors found on this computer. */
  editors: CodeEditor[];
  /** The one the person chose, or null for automatic. */
  chosen: string | null;
  /** The one "Open in …" uses now; null when no editor is installed. */
  current: CodeEditor | null;
}

/** What to open: a session's folder, a project, or one file in either. */
export type CodeEditorTarget = {
  path?: string;
  line?: number;
  /** An editor's id. */ editor?: string;
} & ({ taskId: string } | { workspacePath: string });

/** "src/app.ts:42:7" as its path and position. A plain path has no line. */
export function splitFilePosition(value: string): { path: string; line?: number; column?: number } {
  const match = /^(.+?):(\d{1,7})(?::(\d{1,7}))?$/.exec(value);
  if (!match || Number(match[2]) < 1) return { path: value };
  return {
    path: match[1],
    line: Number(match[2]),
    ...(match[3] ? { column: Math.max(1, Number(match[3])) } : {}),
  };
}

const NOT_TEXT =
  /\.(?:pdf|docx?|pages|rtf|odt|xlsx?|numbers|ods|pptx?|key|odp|png|jpe?g|gif|webp|bmp|ico|hei[cf]|avif|tiff?|mp[34]|m4[av]|mov|webm|wav|aac|ogg|flac|zip|gz|tgz|tar|7z|dmg|pkg|exe|parquet|sqlite|db|glb|woff2?|ttf|otf)$/i;

/** Files a code editor has no use for open in their own app instead. */
export function opensInCodeEditor(filePath: string): boolean {
  return !NOT_TEXT.test(splitFilePosition(filePath).path);
}
