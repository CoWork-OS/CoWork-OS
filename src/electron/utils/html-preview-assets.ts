import * as path from "path";
import { relativePathEscapes } from "./path-containment";
import * as fs from "fs/promises";

const MAX_INLINE_ASSET_BYTES = 1024 * 1024;
const MAX_TOTAL_INLINE_ASSET_BYTES = 2 * 1024 * 1024;

type InlineHtmlPreviewAssetsOptions = {
  htmlContent: string;
  htmlFilePath: string;
  workspaceRoot?: string;
  readTextFile?: (filePath: string) => Promise<string>;
  statFile?: (filePath: string) => Promise<{ size: number }>;
  realpathFile?: (filePath: string) => Promise<string>;
  authorizeReadPath?: (filePath: string) => Promise<string>;
};

/** Authorization failures must not become optional-asset fallbacks. */
export class HtmlPreviewAccessError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "Preview asset access denied", { cause });
    this.name = "HtmlPreviewAccessError";
  }
}

const STYLE_LINK_RE = /<link\b[^>]*>/gi;
const SCRIPT_SRC_RE = /<script\b[^>]*\bsrc\s*=\s*(["'])([^"']+)\1[^>]*>\s*<\/script>/gi;
const ATTR_RE = /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(["'])(.*?)\2/g;

function getAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of tag.matchAll(ATTR_RE)) {
    attrs[match[1].toLowerCase()] = match[3];
  }
  return attrs;
}

/** A valueless attribute such as `defer` or `nomodule`, which getAttributes leaves out. */
function hasBooleanAttribute(tag: string, name: string): boolean {
  const opening = tag.slice(0, tag.indexOf(">") + 1);
  return new RegExp(`\\s${name}(?=[\\s>/=])`, "i").test(opening);
}

function stripUrlDecorators(rawUrl: string): string {
  return rawUrl.split("#", 1)[0].split("?", 1)[0].trim();
}

function shouldInlineAsset(rawUrl: string): boolean {
  const assetUrl = stripUrlDecorators(rawUrl);
  if (!assetUrl) return false;
  if (assetUrl.startsWith("\\")) return false;
  if (assetUrl.includes("..")) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(assetUrl) && !assetUrl.startsWith("//");
}

function resolveAssetPath(rawUrl: string, baseDir: string, workspaceRoot?: string): string | null {
  if (!shouldInlineAsset(rawUrl)) return null;
  const assetUrl = stripUrlDecorators(rawUrl);
  const resolved = path.resolve(baseDir, assetUrl.startsWith("/") ? `.${assetUrl}` : assetUrl);
  if (!workspaceRoot) return resolved;
  const relative = path.relative(path.resolve(workspaceRoot), resolved);
  if (relativePathEscapes(relative)) return null;
  return resolved;
}

function escapeStyleContent(content: string): string {
  return content.replace(/<\/style/gi, "<\\/style");
}

function escapeScriptContent(content: string): string {
  return content.replace(/<\/script/gi, "<\\/script");
}

function escapeAttributeContent(content: string): string {
  return content.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

async function readInlineableAsset(
  assetPath: string,
  state: {
    totalBytes: number;
    workspaceRoot?: string;
    readTextFile: (filePath: string) => Promise<string>;
    statFile: (filePath: string) => Promise<{ size: number }>;
    realpathFile: (filePath: string) => Promise<string>;
    authorizeReadPath?: (filePath: string) => Promise<string>;
  },
): Promise<string | null> {
  let readablePath = assetPath;
  if (state.workspaceRoot) {
    const [realWorkspaceRoot, realAssetPath] = await Promise.all([
      state.realpathFile(state.workspaceRoot),
      state.realpathFile(assetPath),
    ]);
    const relative = path.relative(realWorkspaceRoot, realAssetPath);
    if (relativePathEscapes(relative)) return null;
    readablePath = realAssetPath;
  }
  if (state.authorizeReadPath) {
    try {
      // Keep the route as well as the target: a symlinked project directory
      // can carry an ACL even when its canonical target is elsewhere.
      readablePath = await state.authorizeReadPath(assetPath);
    } catch (cause) {
      throw new HtmlPreviewAccessError(cause);
    }
  }
  const stat = await state.statFile(readablePath);
  if (stat.size > MAX_INLINE_ASSET_BYTES) return null;
  if (state.totalBytes + stat.size > MAX_TOTAL_INLINE_ASSET_BYTES) return null;
  const content = await state.readTextFile(readablePath);
  state.totalBytes += stat.size;
  return content;
}

export async function inlineLocalHtmlPreviewAssets({
  htmlContent,
  htmlFilePath,
  workspaceRoot,
  readTextFile = (filePath) => fs.readFile(filePath, "utf-8"),
  statFile = (filePath) => fs.stat(filePath),
  realpathFile = (filePath) => fs.realpath(filePath),
  authorizeReadPath,
}: InlineHtmlPreviewAssetsOptions): Promise<string> {
  const baseDir = path.dirname(htmlFilePath);
  const state = {
    totalBytes: 0,
    workspaceRoot,
    readTextFile,
    statFile,
    realpathFile,
    authorizeReadPath,
  };
  let output = htmlContent;

  const styleReplacements: Array<{ tag: string; replacement: string }> = [];
  for (const match of output.matchAll(STYLE_LINK_RE)) {
    const tag = match[0];
    const attrs = getAttributes(tag);
    const isStylesheet = attrs.rel?.toLowerCase().split(/\s+/).includes("stylesheet");
    if (!isStylesheet || !attrs.href) {
      styleReplacements.push({ tag, replacement: tag });
      continue;
    }
    const assetPath = resolveAssetPath(attrs.href, baseDir, workspaceRoot);
    if (!assetPath) {
      styleReplacements.push({ tag, replacement: tag });
      continue;
    }
    try {
      const css = await readInlineableAsset(assetPath, state);
      if (css === null) {
        styleReplacements.push({ tag, replacement: tag });
        continue;
      }
      styleReplacements.push({
        tag,
        replacement:
          `<style data-cowork-inline-asset="${escapeAttributeContent(attrs.href)}">\n` +
          `${escapeStyleContent(css)}\n</style>`,
      });
    } catch (error) {
      if (error instanceof HtmlPreviewAccessError) throw error;
      styleReplacements.push({ tag, replacement: tag });
    }
  }

  for (const { tag, replacement } of styleReplacements) {
    output = output.replace(tag, replacement);
  }

  const scriptReplacements: Array<{ tag: string; replacement: string }> = [];
  // Deferred classic scripts ran after parsing when external; inlined they would run at once,
  // before the elements they look for exist, so they move to the end of the body.
  const deferredScripts: string[] = [];
  for (const match of output.matchAll(SCRIPT_SRC_RE)) {
    const tag = match[0];
    const scriptUrl = match[2];
    const attrs = getAttributes(tag);
    const isModule = attrs.type?.trim().toLowerCase() === "module";
    // The legacy fallback for browsers without modules; this one has modules, so it is dropped.
    if (hasBooleanAttribute(tag, "nomodule")) {
      scriptReplacements.push({ tag, replacement: "" });
      continue;
    }
    const assetPath = resolveAssetPath(scriptUrl, baseDir, workspaceRoot);
    if (!assetPath) {
      scriptReplacements.push({ tag, replacement: tag });
      continue;
    }
    try {
      const js = await readInlineableAsset(assetPath, state);
      if (js === null) {
        scriptReplacements.push({ tag, replacement: tag });
        continue;
      }
      // A module stays a module (inline modules also run after parsing, as built apps expect).
      const inlined =
        `<script${isModule ? ' type="module"' : ""} data-cowork-inline-asset="${escapeAttributeContent(scriptUrl)}">\n` +
        `${escapeScriptContent(js)}\n</script>`;
      if (!isModule && hasBooleanAttribute(tag, "defer")) {
        deferredScripts.push(inlined);
        scriptReplacements.push({ tag, replacement: "" });
      } else {
        scriptReplacements.push({ tag, replacement: inlined });
      }
    } catch (error) {
      if (error instanceof HtmlPreviewAccessError) throw error;
      scriptReplacements.push({ tag, replacement: tag });
    }
  }

  for (const { tag, replacement } of scriptReplacements) {
    output = output.replace(tag, replacement);
  }
  if (deferredScripts.length > 0) {
    const closingBody = output.toLowerCase().lastIndexOf("</body>");
    const block = deferredScripts.join("\n");
    output =
      closingBody === -1
        ? `${output}\n${block}`
        : `${output.slice(0, closingBody)}${block}\n${output.slice(closingBody)}`;
  }

  return output;
}
