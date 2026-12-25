import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const PAGE_WIDTH = 960;
const RENDER_TIMEOUT_MS = 15_000;

/** One page of a PDF as a PNG, or undefined when `pdftoppm` is missing or cannot render it. */
export async function renderPdfPageToPng(
  pdfPath: string,
  pageNumber: number,
): Promise<Buffer | undefined> {
  let tempDir: string | undefined;
  try {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-pdf-thumb-"));
    const outputPrefix = path.join(tempDir, "page");
    await execFileAsync(
      "pdftoppm",
      [
        "-f",
        String(pageNumber),
        "-singlefile",
        "-png",
        "-scale-to-x",
        String(PAGE_WIDTH),
        "-scale-to-y",
        "-1",
        pdfPath,
        outputPrefix,
      ],
      { timeout: RENDER_TIMEOUT_MS },
    );
    return await fs.readFile(`${outputPrefix}.png`);
  } catch {
    return undefined;
  } finally {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {
        // Best-effort temp cleanup.
      });
    }
  }
}
