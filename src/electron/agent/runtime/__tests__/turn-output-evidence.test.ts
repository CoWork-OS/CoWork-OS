import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { readProjectFile } from "../../../projects/project-delivery";
import { TurnOutputEvidence } from "../turn-output-evidence";

const filename = "clip.mp4";
const header = Buffer.from([
  0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115, 111, 109,
]);
let workspace: Workspace;
let destination: string;
let evidence: TurnOutputEvidence;

beforeEach(() => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "video-inspection-")));
  workspace = { id: "ws", path: dir, permissions: { read: true, write: true } } as Workspace;
  destination = path.join(dir, filename);
  evidence = new TurnOutputEvidence(workspace, "Save the video as clip.mp4.");
});
afterEach(() => fs.rmSync(workspace.path, { recursive: true, force: true }));

describe("document requests", () => {
  it.each([
    ["Crie um PDF.", ".pdf"],
    ["Por favor, gere o arquivo Relatório.pdf.", "Relatório.pdf"],
    ["Crea un archivo XLSX.", ".xlsx"],
    ["Crée un document DOCX.", ".docx"],
    ["Bir PDF oluştur.", ".pdf"],
    ["Lütfen çıktı/Bütçe.xlsx oluşturun.", "çıktı/Bütçe.xlsx"],
    ["请生成一个PDF文件。", ".pdf"],
    ["创建周报.docx。", "周报.docx"],
  ])("recognizes the requested document in %s", (prompt, expected) => {
    expect(new TurnOutputEvidence(workspace, prompt).missing()).toEqual([expected]);
  });

  it.each([
    "Não crie um PDF.",
    "Que formatos este plano suporta?",
    "Crie um resumo do relatório.pdf.",
    "Crie um leitor de PDF.",
    "Crie um PDF?",
    "No crees un PDF.",
    "Explica “Crea un PDF.”",
    "Ne crée pas de PDF.",
    "Crée un résumé de l'ancien rapport.pdf.",
    "Bir PDF oluşturma.",
    "“Bir PDF oluştur.”",
    "rapor.pdf dosyasını açıkla.",
    "请不要生成一个PDF文件。",
    "请解释「生成一个PDF文件」的含义。",
    "请总结周报.pdf。",
    "How can I create a PDF?",
    "Explain “Save that as report.pdf.”",
    "Do not create a PDF.",
    "Write a summary of existing.pdf",
    "Can this plan create a PDF?",
  ])("requires no new file for %s", (prompt) => {
    const request = new TurnOutputEvidence(workspace, prompt);
    expect(request.required).toBe(false);
    expect(request.missing()).toEqual([]);
  });
});

describe("video delivery checks", () => {
  it("verifies the entire large video and preserves the smaller project review bound", () => {
    fs.writeFileSync(destination, header);
    fs.truncateSync(destination, 17 * 1024 * 1024);
    expect(() => readProjectFile(workspace, { version: 1, kind: "file", path: filename })).toThrow(
      "16 MB",
    );
    const when = Date.now() - 10_000;
    evidence.observeWrite(destination, undefined, when);
    expect(evidence.missing()).toEqual([]);
    // Keep the accepted header and file size unchanged. The last byte must still matter.
    const fd = fs.openSync(destination, "r+");
    try {
      fs.writeSync(fd, Buffer.from([1]), 0, 1, 17 * 1024 * 1024 - 1);
    } finally {
      fs.closeSync(fd);
    }
    expect(evidence.missing()).toEqual([filename]);
  });

  it.each(["empty", "invalid", "oversized", "symlink", "read denied", "old", "wrong digest"])(
    "rejects a video that is %s",
    (kind) => {
      if (kind === "symlink") {
        fs.writeFileSync(destination + ".source", header);
        fs.symlinkSync(destination + ".source", destination);
      } else {
        fs.writeFileSync(
          destination,
          kind === "empty" ? "" : kind === "invalid" ? "This is a placeholder" : header,
        );
      }
      if (kind === "oversized") fs.truncateSync(destination, 500 * 1024 * 1024 + 1);
      if (kind === "read denied") workspace.permissions.read = false;
      const digest =
        kind === "wrong digest"
          ? createHash("sha256").update("different").digest("hex")
          : undefined;
      evidence.observeWrite(destination, digest, kind === "old" ? Date.now() + 1000 : undefined);
      expect(evidence.missing()).toEqual([filename]);
    },
  );

  it("rejects a file replaced by a symlink after the write was observed", () => {
    fs.writeFileSync(destination, header);
    evidence.observeWrite(destination);
    expect(evidence.missing()).toEqual([]);
    fs.renameSync(destination, destination + ".source");
    fs.symlinkSync(destination + ".source", destination);
    expect(evidence.missing()).toEqual([filename]);
  });
});
