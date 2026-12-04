export type WebPagePreview = {
  format: "html";
  previewMode: "sandboxed_iframe";
  title?: string;
  htmlContent?: string;
  sourcePath: string;
  baseDir: string;
  projectRoot?: string;
  framework?: "react" | "vite" | "next" | "html";
  canPreview: boolean;
  /** A React/Vite/Next project with no built page yet: the viewer offers to build it. */
  needsBuild?: boolean;
  previewMessage?: string;
};
