/**
 * Tests for SkillRegistry
 */
/* eslint-disable no-undef -- variables from top-level dynamic import */

import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import JSZip from "jszip";
import type { CustomSkill, SkillRegistryEntry, SkillSearchResult } from "../../../shared/types";
// Legacy content fixtures stop at the transport seam. Security transport
// regressions exercise the real redirect/DNS implementation separately.
vi.mock("../../security/policy-checked-fetch", () => ({
  fetchWithPolicyCheckedRedirects: async (
    url: string,
    init: RequestInit,
    options: { onHop?: (url: string) => void },
  ) => {
    options.onHop?.(url);
    return { response: await fetch(url, init), finalUrl: url, chain: [url] };
  },
}));

// Track file system operations
let mockFiles: Map<string, string> = new Map();
let mockDirs: Set<string> = new Set();
let mockRmSyncThrowOnceFor: string | null = null;
let mockGitLinkPath: string | null = null;
let mockGitManifest: CustomSkill | null = null;

function normalizePath(value: string): string {
  const normalized = value.replace(/\\/g, "/").replace(/\/+/g, "/");
  if (normalized === "/") {
    return normalized;
  }
  return normalized.replace(/\/$/, "");
}

function parentDir(value: string): string {
  const normalized = normalizePath(value);
  const index = normalized.lastIndexOf("/");
  if (index <= 0) {
    return "/";
  }
  return normalized.slice(0, index);
}

function ensureDir(value: string): void {
  let current = normalizePath(value);
  const toCreate: string[] = [];
  while (current && current !== "/" && !mockDirs.has(current)) {
    toCreate.push(current);
    current = parentDir(current);
  }
  mockDirs.add("/");
  for (const dir of toCreate.reverse()) {
    mockDirs.add(dir);
  }
}

function movePath(source: string, destination: string): void {
  const normalizedSource = normalizePath(source);
  const normalizedDestination = normalizePath(destination);

  if (mockFiles.has(normalizedSource)) {
    const value = mockFiles.get(normalizedSource);
    if (value !== undefined) {
      ensureDir(parentDir(normalizedDestination));
      mockFiles.set(normalizedDestination, value);
      mockFiles.delete(normalizedSource);
    }
    return;
  }

  if (mockDirs.has(normalizedSource)) {
    ensureDir(parentDir(normalizedDestination));
    ensureDir(normalizedDestination);
    for (const filePath of Array.from(mockFiles.keys())) {
      if (filePath.startsWith(`${normalizedSource}/`)) {
        const suffix = filePath.slice(normalizedSource.length);
        mockFiles.set(`${normalizedDestination}${suffix}`, mockFiles.get(filePath)!);
        mockFiles.delete(filePath);
      }
    }
    for (const dirPath of Array.from(mockDirs)) {
      if (dirPath === normalizedSource || dirPath.startsWith(`${normalizedSource}/`)) {
        const suffix = dirPath.slice(normalizedSource.length);
        mockDirs.add(`${normalizedDestination}${suffix}`);
        mockDirs.delete(dirPath);
      }
    }
  }
}

function pathExists(value: string): boolean {
  const normalized = normalizePath(value);
  return mockDirs.has(normalized) || mockFiles.has(normalized);
}

function removeMockPath(target: string): void {
  const normalized = normalizePath(target);
  if (mockRmSyncThrowOnceFor && normalized.includes(mockRmSyncThrowOnceFor)) {
    mockRmSyncThrowOnceFor = null;
    const error = new Error(`EPERM, Permission denied: ${target}`) as NodeJS.ErrnoException;
    error.code = "EPERM";
    throw error;
  }

  mockFiles.delete(normalized);
  for (const filePath of Array.from(mockFiles.keys())) {
    if (filePath.startsWith(`${normalized}/`)) {
      mockFiles.delete(filePath);
    }
  }
  for (const dirPath of Array.from(mockDirs)) {
    if (dirPath === normalized || dirPath.startsWith(`${normalized}/`)) {
      mockDirs.delete(dirPath);
    }
  }
}

function listDirEntries(dir: string): Array<{ name: string; isDirectory: boolean }> {
  const normalizedDir = normalizePath(dir);
  const entries = new Map<string, { name: string; isDirectory: boolean }>();

  for (const candidate of mockDirs) {
    if (candidate === normalizedDir) continue;
    if (parentDir(candidate) === normalizedDir) {
      const name = candidate.split("/").pop() || candidate;
      entries.set(name, { name, isDirectory: true });
    }
  }

  for (const candidate of mockFiles.keys()) {
    if (parentDir(candidate) === normalizedDir) {
      const name = candidate.split("/").pop() || candidate;
      entries.set(name, { name, isDirectory: false });
    }
  }

  return Array.from(entries.values());
}

function managedPath(fileName: string): string {
  return `/mock/skills/${fileName}`;
}

// Mock electron app
vi.mock("electron", () => ({
  app: {
    getPath: vi.fn().mockReturnValue("/mock/user/data"),
  },
}));

// Mock child_process for git flows
vi.mock("child_process", () => ({
  execFile: vi.fn(
    (
      command: string,
      args: string[],
      optionsOrCallback: Any,
      maybeCallback?: (error: Error | null, stdout?: string, stderr?: string) => void,
    ) => {
      const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;

      if (!callback) {
        return;
      }

      if (command !== "git") {
        callback(new Error(`Unsupported command: ${command}`));
        return;
      }

      if (args[0] === "--version") {
        callback(null, "git version 2.39.0", "");
        return;
      }

      if (args[0] === "clone") {
        const targetDir = normalizePath(args[args.length - 1] || "/tmp/clone");
        ensureDir(targetDir);
        const sourceUrl = args[args.length - 2] || "";
        if (mockGitLinkPath) {
          if (mockGitLinkPath === "support" || mockGitLinkPath === "skills") {
            ensureDir(`${targetDir}/${mockGitLinkPath}`);
            mockFiles.set(`${targetDir}/${mockGitLinkPath}/external-secret.txt`, "outside data");
          } else {
            mockFiles.set(`${targetDir}/${mockGitLinkPath}`, "outside data");
          }
        }
        const writeBundle = (dir: string, name: string) => {
          ensureDir(`${targetDir}/${dir}`);
          mockFiles.set(
            `${targetDir}/${dir}/SKILL.md`,
            `---\nname: ${name}\ndescription: ${name} from a multi-skill repo\n---\n# ${name}\n`,
          );
        };
        if (mockGitManifest) {
          mockFiles.set(`${targetDir}/skill.json`, JSON.stringify(mockGitManifest));
        } else if (sourceUrl.includes("multi-skill-repo")) {
          writeBundle("skills/beta", "Beta Skill");
          writeBundle("skills/alpha", "Alpha Skill");
          writeBundle("skills/alpha-copy", "Alpha Skill");
          ensureDir(`${targetDir}/skills/not-a-skill`);
          mockFiles.set(`${targetDir}/skills/not-a-skill/README.md`, "no skill here");
        } else if (sourceUrl.includes("multi-root-skill-repo")) {
          writeBundle("alpha", "Alpha Skill");
          writeBundle("beta", "Beta Skill");
        } else if (sourceUrl.includes("huge-skill-repo")) {
          for (let index = 0; index < 51; index += 1) {
            writeBundle(`skills/skill-${index}`, `Skill ${index}`);
          }
        } else if (sourceUrl.includes("nested-skill-repo")) {
          ensureDir(`${targetDir}/skills/karpathy-guidelines`);
          mockFiles.set(
            `${targetDir}/skills/karpathy-guidelines/SKILL.md`,
            "---\nname: Nested Imported Skill\ndescription: Imported from a nested git skill repo\n---\n# Nested Imported Skill\n",
          );
        } else {
          mockFiles.set(
            `${targetDir}/SKILL.md`,
            "---\nname: Git Imported Skill\ndescription: Imported from a git repo\n---\n# Git Imported Skill\n",
          );
        }
        callback(null, "", "");
        return;
      }

      callback(new Error(`Unsupported git args: ${args.join(" ")}`));
    },
  ),
}));

// Mock fs module
vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn().mockImplementation((p: string) => pathExists(p)),
    readFileSync: vi.fn().mockImplementation((p: string) => {
      const normalized = normalizePath(p);
      const value = mockFiles.get(normalized);
      if (value === undefined) {
        throw new Error(`File not found: ${p}`);
      }
      return value;
    }),
    writeFileSync: vi.fn().mockImplementation((p: string, content: string) => {
      const normalized = normalizePath(p);
      ensureDir(parentDir(normalized));
      mockFiles.set(normalized, content);
    }),
    copyFileSync: vi.fn().mockImplementation((src: string, dest: string) => {
      const normalizedSrc = normalizePath(src);
      const normalizedDest = normalizePath(dest);
      const value = mockFiles.get(normalizedSrc);
      if (value === undefined) {
        throw new Error(`File not found: ${src}`);
      }
      ensureDir(parentDir(normalizedDest));
      mockFiles.set(normalizedDest, value);
    }),
    readdirSync: vi
      .fn()
      .mockImplementation((dir: string, options?: { withFileTypes?: boolean }) => {
        const entries = listDirEntries(dir);
        if (options?.withFileTypes) {
          return entries.map((entry) => ({
            name: entry.name,
            isDirectory: () => entry.isDirectory,
            isFile: () => !entry.isDirectory,
          }));
        }
        return entries.map((entry) => entry.name);
      }),
    mkdirSync: vi.fn().mockImplementation((dir: string) => {
      ensureDir(dir);
    }),
    renameSync: vi.fn().mockImplementation((src: string, dest: string) => {
      movePath(src, dest);
    }),
    statSync: vi.fn().mockImplementation((p: string) => {
      const normalized = normalizePath(p);
      if (mockFiles.has(normalized)) {
        return {
          size: Buffer.byteLength(mockFiles.get(normalized) || "", "utf8"),
          isDirectory: () => false,
          isFile: () => true,
        };
      }
      if (mockDirs.has(normalized)) {
        return { size: 0, isDirectory: () => true, isFile: () => false };
      }
      throw new Error(`Path not found: ${p}`);
    }),
    lstatSync: vi.fn().mockImplementation((p: string) => {
      const normalized = normalizePath(p);
      if (mockGitLinkPath && normalized.endsWith(`/${mockGitLinkPath}`)) {
        return {
          size: 0,
          isDirectory: () => false,
          isFile: () => false,
          isSymbolicLink: () => true,
        };
      }
      if (mockFiles.has(normalized)) {
        return {
          size: Buffer.byteLength(mockFiles.get(normalized) || "", "utf8"),
          isDirectory: () => false,
          isFile: () => true,
          isSymbolicLink: () => false,
        };
      }
      if (mockDirs.has(normalized)) {
        return {
          size: 0,
          isDirectory: () => true,
          isFile: () => false,
          isSymbolicLink: () => false,
        };
      }
      throw new Error(`Path not found: ${p}`);
    }),
    readlinkSync: vi.fn().mockImplementation(() => {
      throw new Error("No symlinks in mock fs");
    }),
    unlinkSync: vi.fn().mockImplementation((p: string) => {
      mockFiles.delete(normalizePath(p));
    }),
    chmodSync: vi.fn(),
    rmSync: vi.fn().mockImplementation((target: string) => {
      removeMockPath(target);
    }),
  },
  existsSync: vi.fn().mockImplementation((p: string) => pathExists(p)),
  readFileSync: vi.fn().mockImplementation((p: string) => {
    const normalized = normalizePath(p);
    const value = mockFiles.get(normalized);
    if (value === undefined) {
      throw new Error(`File not found: ${p}`);
    }
    return value;
  }),
  writeFileSync: vi.fn().mockImplementation((p: string, content: string) => {
    const normalized = normalizePath(p);
    ensureDir(parentDir(normalized));
    mockFiles.set(normalized, content);
  }),
  copyFileSync: vi.fn().mockImplementation((src: string, dest: string) => {
    const normalizedSrc = normalizePath(src);
    const normalizedDest = normalizePath(dest);
    const value = mockFiles.get(normalizedSrc);
    if (value === undefined) {
      throw new Error(`File not found: ${src}`);
    }
    ensureDir(parentDir(normalizedDest));
    mockFiles.set(normalizedDest, value);
  }),
  readdirSync: vi.fn().mockImplementation((dir: string, options?: { withFileTypes?: boolean }) => {
    const entries = listDirEntries(dir);
    if (options?.withFileTypes) {
      return entries.map((entry) => ({
        name: entry.name,
        isDirectory: () => entry.isDirectory,
        isFile: () => !entry.isDirectory,
      }));
    }
    return entries.map((entry) => entry.name);
  }),
  mkdirSync: vi.fn().mockImplementation((dir: string) => {
    ensureDir(dir);
  }),
  renameSync: vi.fn().mockImplementation((src: string, dest: string) => {
    movePath(src, dest);
  }),
  statSync: vi.fn().mockImplementation((p: string) => {
    const normalized = normalizePath(p);
    if (mockFiles.has(normalized)) {
      return {
        size: Buffer.byteLength(mockFiles.get(normalized) || "", "utf8"),
        isDirectory: () => false,
        isFile: () => true,
      };
    }
    if (mockDirs.has(normalized)) {
      return { size: 0, isDirectory: () => true, isFile: () => false };
    }
    throw new Error(`Path not found: ${p}`);
  }),
  lstatSync: vi.fn().mockImplementation((p: string) => {
    const normalized = normalizePath(p);
    if (mockGitLinkPath && normalized.endsWith(`/${mockGitLinkPath}`)) {
      return { size: 0, isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true };
    }
    if (mockFiles.has(normalized)) {
      return {
        size: Buffer.byteLength(mockFiles.get(normalized) || "", "utf8"),
        isDirectory: () => false,
        isFile: () => true,
        isSymbolicLink: () => false,
      };
    }
    if (mockDirs.has(normalized)) {
      return {
        size: 0,
        isDirectory: () => true,
        isFile: () => false,
        isSymbolicLink: () => false,
      };
    }
    throw new Error(`Path not found: ${p}`);
  }),
  readlinkSync: vi.fn().mockImplementation(() => {
    throw new Error("No symlinks in mock fs");
  }),
  unlinkSync: vi.fn().mockImplementation((p: string) => {
    mockFiles.delete(normalizePath(p));
  }),
  chmodSync: vi.fn(),
  rmSync: vi.fn().mockImplementation((target: string) => {
    removeMockPath(target);
  }),
}));

// Mock fetch
const mockFetch = vi.fn();
global.fetch = (async (...args: Parameters<typeof fetch>) => {
  const response = await mockFetch(...args);
  // Older fixtures supplied arrayBuffer only; expose those fixtures as streaming bodies.
  if (response && !response.body && response.arrayBuffer) {
    response.body = new Response(await response.arrayBuffer()).body;
  }
  return response;
}) as typeof fetch;

// Dynamic import after mocking
const { SkillRegistry, resetSkillRegistry } = await import("../skill-registry");

// Helper to create a mock skill
function createMockSkill(overrides: Partial<CustomSkill> = {}): CustomSkill {
  return {
    id: "test-skill",
    name: "Test Skill",
    description: "A test skill",
    icon: "🧪",
    prompt: "Test prompt content",
    enabled: true,
    ...overrides,
  };
}

// Helper to create a mock registry entry
function createMockRegistryEntry(overrides: Partial<SkillRegistryEntry> = {}): SkillRegistryEntry {
  return {
    id: "test-skill",
    name: "Test Skill",
    description: "A test skill",
    version: "1.0.0",
    author: "Test Author",
    ...overrides,
  };
}

describe("SkillRegistry", () => {
  let registry: SkillRegistry;

  beforeEach(() => {
    vi.clearAllMocks();
    mockFiles.clear();
    mockRmSyncThrowOnceFor = null;
    mockGitLinkPath = null;
    mockGitManifest = null;
    mockDirs = new Set(["/", "/mock", "/mock/skills", "/mock/user", "/mock/user/data"]);
    mockFetch.mockReset();
    resetSkillRegistry();
    registry = new SkillRegistry({
      registryUrl: "https://test-registry.com/api",
      managedSkillsDir: "/mock/skills",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetSkillRegistry();
  });

  describe("constructor", () => {
    it("should use default registry URL when not provided", () => {
      const defaultRegistry = new SkillRegistry({
        managedSkillsDir: "/mock/skills",
      });
      expect(defaultRegistry.getRegistryUrl()).toBe(
        "https://raw.githubusercontent.com/CoWork-OS/CoWork-OS/main/registry",
      );
    });

    it("should use custom registry URL when provided", () => {
      expect(registry.getRegistryUrl()).toBe("https://test-registry.com/api");
    });
  });

  describe("search", () => {
    it("should search for skills and return results", async () => {
      const mockResults: SkillSearchResult = {
        query: "test",
        total: 2,
        page: 1,
        pageSize: 20,
        results: [
          createMockRegistryEntry({ id: "skill-1", name: "Skill 1" }),
          createMockRegistryEntry({ id: "skill-2", name: "Skill 2" }),
        ],
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockResults),
      });

      const result = await registry.search("test");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/skills/search?q=test"),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(result.total).toBe(2);
      expect(result.results).toHaveLength(2);
    });

    it("should include pagination parameters", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({ query: "test", total: 0, page: 2, pageSize: 10, results: [] }),
      });

      await registry.search("test", { page: 2, pageSize: 10 });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(/page=2.*pageSize=10|pageSize=10.*page=2/),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it("should return empty results on fetch error", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network error"));

      const result = await registry.search("test");

      expect(result.total).toBe(0);
      expect(result.results).toHaveLength(0);
      expect(result.failed).toBe(true);
    });

    it("says that ClawHub or the static catalog could not be reached", async () => {
      mockFetch.mockRejectedValue(new Error("Network error"));
      const catalog = new SkillRegistry({
        registryUrl: "https://raw.githubusercontent.com/example/skills/main/registry",
        managedSkillsDir: "/mock/skills",
      });

      expect(await registry.searchClawHub("test")).toMatchObject({ results: [], failed: true });
      expect(await catalog.search("test")).toMatchObject({ results: [], failed: true });
      expect(await catalog.getSkillDetails("test")).toBeNull();
    });

    it("tells an empty catalog search apart from a failed one", async () => {
      mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ skills: [] }) });
      const catalog = new SkillRegistry({
        registryUrl: "https://raw.githubusercontent.com/example/skills/main/registry",
        managedSkillsDir: "/mock/skills",
      });

      const result = await catalog.search("test");
      expect(result.results).toEqual([]);
      expect(result.failed).toBeUndefined();

      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: "success", value: [] }),
      });
      const clawHub = await registry.searchClawHub("test");
      expect(clawHub.results).toEqual([]);
      expect(clawHub.failed).toBeUndefined();
    });

    it("should return empty results on non-ok response", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      });

      const result = await registry.search("test");

      expect(result.total).toBe(0);
      expect(result.results).toHaveLength(0);
    });
  });

  describe("getSkillDetails", () => {
    it("should fetch skill details by id", async () => {
      const mockEntry = createMockRegistryEntry();

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockEntry),
      });

      const result = await registry.getSkillDetails("test-skill");

      expect(mockFetch).toHaveBeenCalledWith(
        "https://test-registry.com/api/skills/test-skill",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(result).toEqual(mockEntry);
    });

    it("should return null for 404 response", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      });

      const result = await registry.getSkillDetails("non-existent");

      expect(result).toBeNull();
    });

    it("should return null on fetch error", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network error"));

      const result = await registry.getSkillDetails("test-skill");

      expect(result).toBeNull();
    });
  });

  describe("install", () => {
    it("should download and install a skill", async () => {
      const mockSkillData = createMockSkill();

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockSkillData),
      });

      const progressUpdates: string[] = [];
      const result = await registry.install("test-skill", undefined, (progress) => {
        progressUpdates.push(progress.status);
      });

      expect(result.success).toBe(true);
      expect(result.skill).toBeDefined();
      expect(result.skill?.id).toBe("test-skill");
      expect(result.skill?.source).toBe("managed");
      expect(progressUpdates).toContain("downloading");
      expect(progressUpdates).toContain("completed");
    });

    it("should include version in download URL when provided", async () => {
      const mockSkillData = createMockSkill();

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockSkillData),
      });

      await registry.install("test-skill", "1.2.3");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("version=1.2.3"),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it("should return error on failed download", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: "Not Found",
      });

      const result = await registry.install("non-existent");

      expect(result.success).toBe(false);
      expect(result.error).toContain("Failed to download");
    });

    it("should return error on invalid skill data", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ invalid: "data" }),
      });

      const result = await registry.install("test-skill");

      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill data");
    });

    it("should call progress callback with failure on error", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network error"));

      const progressUpdates: string[] = [];
      await registry.install("test-skill", undefined, (progress) => {
        progressUpdates.push(progress.status);
      });

      expect(progressUpdates).toContain("failed");
    });
  });

  describe("external imports", () => {
    it("stops a compressed ZIP bomb during inflation rather than allocating the full entry", async () => {
      const zip = new JSZip();
      zip.file("SKILL.md", "x".repeat(2 * 1024 * 1024));
      const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
      const loaded = await JSZip.loadAsync(bytes);
      const wholeEntry = vi.spyOn(loaded.files["SKILL.md"], "async");
      vi.spyOn(JSZip, "loadAsync").mockResolvedValueOnce(loaded);
      mockFetch.mockResolvedValueOnce(new Response(bytes));
      await expect((registry as Any).downloadClawHubFiles("bomb", "1")).rejects.toThrow(
        "524288-byte limit",
      );
      expect(wholeEntry).not.toHaveBeenCalled();
    });

    it("bounds actual inflation even when ZIP metadata claims the file is tiny", async () => {
      const zip = new JSZip();
      zip.file("SKILL.md", "x".repeat(2 * 1024 * 1024));
      const bytes = Buffer.from(
        await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }),
      );
      const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      bytes.writeUInt32LE(1, central + 24);
      mockFetch.mockResolvedValueOnce(new Response(bytes));
      await expect((registry as Any).downloadClawHubFiles("forged", "1")).rejects.toThrow(
        "524288-byte limit",
      );
    });

    it("enforces the cumulative expanded bundle budget across individually valid entries", async () => {
      const zip = new JSZip();
      for (let i = 0; i < 11; i++) zip.file(`file-${i}.md`, "x".repeat(512 * 1024));
      mockFetch.mockResolvedValueOnce(
        new Response(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })),
      );
      await expect((registry as Any).downloadClawHubFiles("many", "1")).rejects.toThrow(
        "byte limit",
      );
    });

    it("stops compressed downloads whose actual bytes exceed the limit without content-length", async () => {
      const cancel = vi.fn();
      mockFetch.mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(5 * 1024 * 1024));
              c.enqueue(new Uint8Array(1));
            },
            cancel,
          }),
        ),
      );
      await expect((registry as Any).downloadClawHubFiles("large", "1")).rejects.toThrow(
        "5242880-byte limit",
      );
      expect(cancel).toHaveBeenCalledOnce();
    });

    it("installs a skill from a raw JSON URL", async () => {
      const mockSkillData = createMockSkill({ id: "remote-json" });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        headers: {
          get: () => "application/json",
        },
        arrayBuffer: () => {
          const bytes = Buffer.from(JSON.stringify(mockSkillData), "utf8");
          return Promise.resolve(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          );
        },
      });

      const result = await registry.installFromUrl("https://example.com/remote-json.json");

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("remote-json");
      expect(mockFiles.has(managedPath("remote-json.json"))).toBe(true);
    });

    it("installs a skill bundle from a raw SKILL.md URL", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        headers: {
          get: () => "text/markdown",
        },
        arrayBuffer: () => {
          const bytes = Buffer.from(
            "---\nname: Imported Bundle\ndescription: Imported bundle description\n---\n# Imported Bundle\n",
            "utf8",
          );
          return Promise.resolve(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          );
        },
      });

      const result = await registry.installFromUrl("https://example.com/skills/SKILL.md");

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("imported-bundle");
      expect(result.skill?.invocation?.disableModelInvocation).toBe(true);
      expect(mockFiles.has(managedPath("imported-bundle.json"))).toBe(true);
      expect(mockFiles.has(managedPath("imported-bundle/SKILL.md"))).toBe(true);
    });

    describe("SKILL.md frontmatter parsing", () => {
      const installMarkdown = async (frontmatter: string) => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          headers: {
            get: () => "text/markdown",
          },
          arrayBuffer: () => {
            const bytes = Buffer.from(`---\n${frontmatter}\n---\n# Body\n`, "utf8");
            return Promise.resolve(
              bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
            );
          },
        });
        return registry.installFromUrl("https://example.com/skills/SKILL.md");
      };

      it.each([
        [
          "folded block scalar",
          "name: yaml-skill\ndescription: >\n  First line of the\n  description.\n",
          "First line of the description.",
        ],
        [
          "folded block scalar with strip chomping",
          "name: yaml-skill\ndescription: >-\n  Folded and\n  stripped",
          "Folded and stripped",
        ],
        [
          "literal block scalar",
          "name: yaml-skill\ndescription: |\n  Line one\n  Line two\n",
          "Line one\nLine two",
        ],
        [
          "single-quoted scalar with escaped quote",
          "name: yaml-skill\ndescription: 'Port a composition''s source: one-way.'",
          "Port a composition's source: one-way.",
        ],
        [
          "double-quoted scalar with escapes",
          'name: yaml-skill\ndescription: "Use for \\"quoted\\" input: PRs, URLs."',
          'Use for "quoted" input: PRs, URLs.',
        ],
        [
          "single-quoted scalar wrapping double quotes",
          "name: yaml-skill\ndescription: '\"Quoted on purpose\"'",
          '"Quoted on purpose"',
        ],
        ["plain scalar", "name: yaml-skill\ndescription: Plain description", "Plain description"],
        [
          "invalid YAML (falls back to the line parser)",
          "name: yaml-skill\ndescription: Use when: (1) a command fails",
          "Use when: (1) a command fails",
        ],
      ])("reads the description from a %s", async (_label, frontmatter, expected) => {
        const result = await installMarkdown(frontmatter);

        expect(result.success).toBe(true);
        expect(result.skill?.id).toBe("yaml-skill");
        expect(result.skill?.description).toBe(expected);
      });

      it.each([
        ["block list", "tags:\n  - video\n  - 'motion'"],
        ["flow list", "tags: [video, motion]"],
      ])("reads tags from a %s", async (_label, tags) => {
        const result = await installMarkdown(`name: yaml-skill\ndescription: Tagged\n${tags}`);

        expect(result.success).toBe(true);
        expect(result.skill?.metadata?.tags).toEqual(["video", "motion", "external"]);
      });

      it("keeps scalars as strings and maps null to the default", async () => {
        const result = await installMarkdown(
          "name: 2048\ndescription: Numeric name\nauthor: 1.10\nicon: null",
        );

        expect(result.success).toBe(true);
        expect(result.skill?.id).toBe("2048");
        expect(result.skill?.metadata?.author).toBe("1.10");
        expect(result.skill?.icon).not.toBe("null");
      });
    });

    it.each(["SKILL.md", "metadata.json", "support", "skills", "manifest.json"])(
      "rejects Git symlink %s before reading or copying imported data",
      async (linkPath) => {
        mockGitLinkPath = linkPath;
        const fs = await import("fs");
        const read = vi.mocked(fs.readFileSync);
        const copy = vi.mocked(fs.copyFileSync);
        read.mockClear();
        copy.mockClear();
        const result = await registry.installFromGit("https://github.com/example/skill-repo");
        expect(result.success).toBe(false);
        expect(result.error).toContain("symbolic links");
        expect(read.mock.calls.some(([file]) => String(file).includes(linkPath))).toBe(false);
        expect(copy).not.toHaveBeenCalled();
      },
    );

    it("installs a skill bundle from a git repository", async () => {
      const result = await registry.installFromGit("https://github.com/example/skill-repo");

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("git-imported-skill");
      expect(mockFiles.has(managedPath("git-imported-skill.json"))).toBe(true);
      expect(mockFiles.has(managedPath("git-imported-skill/SKILL.md"))).toBe(true);
    });

    it("rejects real external file and directory symlinks in a Git checkout", async () => {
      const actualFs = await vi.importActual<typeof import("node:fs")>("node:fs");
      const os = await import("node:os");
      const path = await import("node:path");
      const fs = await import("fs");
      const dir = actualFs.mkdtempSync(path.join(os.tmpdir(), "cowork-git-source-"));
      const outside = actualFs.mkdtempSync(path.join(os.tmpdir(), "cowork-git-outside-"));
      const originalLstat = vi.mocked(fs.lstatSync).getMockImplementation()!;
      const originalReaddir = vi.mocked(fs.readdirSync).getMockImplementation()!;
      try {
        actualFs.writeFileSync(path.join(outside, "secret.txt"), "outside data");
        vi.mocked(fs.lstatSync).mockImplementation(actualFs.lstatSync);
        vi.mocked(fs.readdirSync).mockImplementation(actualFs.readdirSync);
        for (const name of ["support", "skills", "SKILL.md", "metadata.json", "manifest.json"]) {
          const link = path.join(dir, name);
          actualFs.symlinkSync(
            name.endsWith(".json") || name.endsWith(".md")
              ? path.join(outside, "secret.txt")
              : outside,
            link,
          );
          expect(() => (registry as Any).rejectGitImportSymlinks(dir)).toThrow("symbolic links");
          actualFs.unlinkSync(link);
        }
        actualFs.mkdirSync(path.join(dir, "skills"));
        actualFs.writeFileSync(path.join(dir, "skills", "SKILL.md"), "normal bundle");
        expect(() => (registry as Any).rejectGitImportSymlinks(dir)).not.toThrow();
      } finally {
        vi.mocked(fs.lstatSync).mockImplementation(originalLstat);
        vi.mocked(fs.readdirSync).mockImplementation(originalReaddir);
        actualFs.rmSync(dir, { recursive: true, force: true });
        actualFs.rmSync(outside, { recursive: true, force: true });
      }
    });

    it("rejects SSH-style git URLs before cloning because they cannot be network-policy checked", async () => {
      const result = await registry.installFromGit("git@github.com:example/skill-repo.git");

      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid or unsupported git URL");
    });

    it("does not fail a git install when temporary clone cleanup hits EPERM once", async () => {
      mockRmSyncThrowOnceFor = ".tmp-skill-repo-";

      const result = await registry.installFromGit("https://github.com/example/skill-repo");

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("git-imported-skill");
      expect(mockFiles.has(managedPath("git-imported-skill.json"))).toBe(true);
      expect(mockFiles.has(managedPath("git-imported-skill/SKILL.md"))).toBe(true);
    });

    it("installs every skills/*/SKILL.md bundle from a multi-skill git repository", async () => {
      const result = await registry.installFromGit("https://github.com/example/multi-skill-repo");

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("alpha-skill");
      expect(result.results?.map((entry) => [entry.bundle, entry.success])).toEqual([
        ["alpha", true],
        ["alpha-copy", false],
        ["beta", true],
      ]);
      expect(result.error).toBe(
        "Installed 2 of 3 skills. Not installed: alpha-copy (Skill alpha-skill is already installed)",
      );
      for (const id of ["alpha-skill", "beta-skill"]) {
        expect(mockFiles.has(managedPath(`${id}.json`))).toBe(true);
        expect(mockFiles.has(managedPath(`${id}/SKILL.md`))).toBe(true);
      }
    });

    it("installs every top-level */SKILL.md bundle from a git repository", async () => {
      const result = await registry.installFromGit(
        "https://github.com/example/multi-root-skill-repo",
      );

      expect(result.success).toBe(true);
      expect(result.error).toBeUndefined();
      expect(result.results?.map((entry) => entry.skill?.id)).toEqual([
        "alpha-skill",
        "beta-skill",
      ]);
    });

    it("reports skills that are already installed when re-importing a multi-skill repository", async () => {
      await registry.installFromGit("https://github.com/example/multi-root-skill-repo");

      const result = await registry.installFromGit(
        "https://github.com/example/multi-root-skill-repo",
      );

      expect(result.success).toBe(false);
      expect(result.results?.every((entry) => !entry.success)).toBe(true);
      expect(result.error).toBe(
        "Installed 0 of 2 skills. Not installed: alpha (Skill alpha-skill is already installed); beta (Skill beta-skill is already installed)",
      );
    });

    it("rejects repositories with more skills than the import limit", async () => {
      const result = await registry.installFromGit("https://github.com/example/huge-skill-repo");

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "Repository contains 51 skills; Git import supports up to 50 per repository",
      );
      expect([...mockFiles.keys()].some((file) => file.startsWith(managedPath("skill-")))).toBe(
        false,
      );
    });

    it("installs a single nested skills/*/SKILL.md bundle from a git repository", async () => {
      const result = await registry.installFromGit("https://github.com/example/nested-skill-repo");

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("nested-imported-skill");
      expect(mockFiles.has(managedPath("nested-imported-skill.json"))).toBe(true);
      expect(mockFiles.has(managedPath("nested-imported-skill/SKILL.md"))).toBe(true);
    });

    it("rejects oversized remote skill instructions before import", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        headers: {
          get: (name: string) => (name === "content-type" ? "text/markdown" : "600000"),
        },
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
      });

      const result = await registry.installFromUrl("https://example.com/skills/SKILL.md");

      expect(result.success).toBe(false);
      expect(result.error).toContain("exceeds");
    });
  });

  describe("clawhub imports", () => {
    it("returns the top downloaded ClawHub skills when the query is empty", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            status: "success",
            value: {
              page: [
                {
                  ownerHandle: "pskoett",
                  latestVersion: { version: "3.0.10" },
                  skill: {
                    slug: "self-improving-agent",
                    displayName: "self-improving-agent",
                    summary: "Captures learnings and corrections.",
                    stats: {
                      downloads: 323357,
                      stars: 2819,
                      installsCurrent: 5090,
                      installsAllTime: 5348,
                    },
                    tags: { latest: "3.0.10" },
                  },
                },
              ],
            },
          }),
      });

      const result = await registry.searchClawHub("", { pageSize: 10 });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://wry-manatee-359.convex.cloud/api/query",
        expect.objectContaining({
          method: "POST",
        }),
      );
      expect(result.results).toHaveLength(1);
      expect(result.results[0]?.id).toBe("self-improving-agent");
      expect(result.results[0]?.downloads).toBe(323357);
      expect(result.results[0]?.stars).toBe(2819);
      expect(result.results[0]?.installsCurrent).toBe(5090);
      expect(result.results[0]?.installsAllTime).toBe(5348);
    });

    it("searches ClawHub and falls back to exact slug lookup", async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              status: "success",
              value: [],
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              skill: {
                slug: "self-improving-agent",
                displayName: "self-improving-agent",
                summary: "Captures learnings and corrections.",
                tags: { latest: "3.0.10" },
                stats: { downloads: 12 },
              },
              owner: { handle: "pskoett" },
              latestVersion: { version: "3.0.10" },
            }),
        });

      const result = await registry.searchClawHub("self improving");

      expect(result.results).toHaveLength(1);
      expect(result.results[0]?.id).toBe("self-improving-agent");
      expect(result.results[0]?.source).toBe("clawhub");
      expect(result.results[0]?.downloads).toBe(12);
    });

    it("searches ClawHub and returns stats-rich action results", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            status: "success",
            value: [
              {
                ownerHandle: "pskoett",
                version: { version: "3.0.10" },
                skill: {
                  slug: "self-improving-agent",
                  displayName: "self-improving-agent",
                  summary: "Captures learnings and corrections.",
                  stats: {
                    downloads: 323357,
                    stars: 2819,
                    installsCurrent: 5090,
                    installsAllTime: 5348,
                  },
                  tags: { latest: "3.0.10" },
                },
              },
            ],
          }),
      });

      const result = await registry.searchClawHub("self improving agent");

      expect(mockFetch).toHaveBeenCalledWith(
        "https://wry-manatee-359.convex.cloud/api/action",
        expect.objectContaining({
          method: "POST",
        }),
      );
      expect(result.results).toHaveLength(1);
      expect(result.results[0]?.id).toBe("self-improving-agent");
      expect(result.results[0]?.stars).toBe(2819);
      expect(result.results[0]?.downloads).toBe(323357);
      expect(result.results[0]?.installsCurrent).toBe(5090);
      expect(result.results[0]?.installsAllTime).toBe(5348);
    });

    it("downloads and installs a ClawHub zip bundle", async () => {
      const zip = new JSZip();
      zip.file(
        "SKILL.md",
        "---\nname: Self Improving Agent\ndescription: Learns from failures.\n---\n# Self Improving Agent\n",
      );
      zip.file("references/guide.md", "# Guide");
      const zipBytes = await zip.generateAsync({ type: "uint8array" });

      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              skill: {
                slug: "self-improving-agent",
                displayName: "self-improving-agent",
                summary: "Captures learnings and corrections.",
                tags: { latest: "3.0.10" },
              },
              owner: { handle: "pskoett" },
              latestVersion: { version: "3.0.10" },
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          arrayBuffer: () =>
            Promise.resolve(
              zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength),
            ),
        });

      const result = await registry.installFromClawHub(
        "https://clawhub.ai/pskoett/self-improving-agent",
      );

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("self-improving-agent");
      expect(result.skill?.metadata?.homepage).toBe(
        "https://clawhub.ai/pskoett/self-improving-agent",
      );
      expect(mockFiles.has(managedPath("self-improving-agent.json"))).toBe(true);
      expect(mockFiles.has(managedPath("self-improving-agent/SKILL.md"))).toBe(true);
      expect(mockFiles.has(managedPath("self-improving-agent/references/guide.md"))).toBe(true);
    });

    it("preserves the ClawHub slug even when the bundle frontmatter uses a different id", async () => {
      const zip = new JSZip();
      zip.file(
        "SKILL.md",
        "---\nname: self-improvement\ndescription: Learns from failures.\n---\n# Self Improvement\n",
      );
      const zipBytes = await zip.generateAsync({ type: "uint8array" });

      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              skill: {
                slug: "self-improving-agent",
                displayName: "self-improving-agent",
                summary: "Captures learnings and corrections.",
                tags: { latest: "3.0.10" },
              },
              owner: { handle: "pskoett" },
              latestVersion: { version: "3.0.10" },
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          arrayBuffer: () =>
            Promise.resolve(
              zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength),
            ),
        });

      const result = await registry.installFromClawHub(
        "https://clawhub.ai/pskoett/self-improving-agent",
      );

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("self-improving-agent");
      expect(mockFiles.has(managedPath("self-improving-agent.json"))).toBe(true);
    });

    describe("a slug that several authors use", () => {
      type Published = { owner: string; slug: string; code: string; aliases?: string[] };

      /** Answers like clawhub.ai: 409 for a shared slug, one author's skill for `ownerHandle`. */
      async function publish(skills: Published[], listedOwner?: string) {
        const zips = new Map<Published, Uint8Array>();
        for (const skill of skills) {
          const zip = new JSZip();
          zip.file(
            "SKILL.md",
            `---\nname: ${skill.slug}\ndescription: PDFs.\n---\n${skill.code}\n`,
          );
          zips.set(skill, await zip.generateAsync({ type: "uint8array" }));
        }
        mockFetch.mockImplementation(async (address: string) => {
          const url = new URL(address);
          const slug = url.searchParams.get("slug") ?? url.pathname.split("/")[4];
          const owner = url.searchParams.get("ownerHandle");
          const matches = skills.filter(
            (skill) =>
              (skill.slug === slug || skill.aliases?.includes(slug)) &&
              (!owner || skill.owner === owner),
          );
          if (matches.length === 0) return { ok: false, status: 404 };
          if (matches.length > 1) {
            return {
              ok: false,
              status: 409,
              json: async () => ({
                code: "AMBIGUOUS_SKILL_SLUG",
                slug,
                matches: matches.map((skill) => ({ ownerHandle: skill.owner, slug })),
              }),
            };
          }
          const [skill] = matches;
          if (url.pathname.endsWith("/download")) {
            const zip = zips.get(skill)!;
            return {
              ok: true,
              status: 200,
              arrayBuffer: async () =>
                zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength),
            };
          }
          if (url.pathname.endsWith("/versions")) {
            return { ok: true, status: 200, json: async () => ({ items: [{ version: "1.0.0" }] }) };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              skill: { slug: skill.slug, displayName: skill.slug },
              owner: { handle: listedOwner ?? skill.owner },
            }),
          };
        });
      }

      const shared: Published[] = [
        { owner: "alice", slug: "pdf", code: "# Alice's code" },
        { owner: "bob", slug: "pdf", code: "# Bob's code" },
      ];
      const requests = () => mockFetch.mock.calls.map(([address]) => new URL(address));
      const installedCode = () => String(mockFiles.get(managedPath("pdf/SKILL.md")));

      it.each([
        "clawhub:bob/pdf",
        "clawhub:@Bob/pdf",
        "@bob/pdf",
        "https://clawhub.ai/bob/pdf",
        "https://clawhub.ai/bob/skills/pdf",
      ])("installs the code of the author named in %s", async (identifier) => {
        await publish(shared);

        const result = await registry.installFromClawHub(identifier);

        expect(result.error).toBeUndefined();
        expect(result.skill?.metadata).toMatchObject({
          author: "bob",
          homepage: "https://clawhub.ai/bob/pdf",
        });
        expect(installedCode()).toContain("# Bob's code");
        // The lookup, the versions and the download all ask for this author.
        expect(requests().map((url) => url.pathname)).toEqual([
          "/api/v1/skills/pdf",
          "/api/v1/skills/pdf/versions",
          "/api/v1/download",
        ]);
        expect(requests().every((url) => url.searchParams.get("ownerHandle") === "bob")).toBe(true);
      });

      it("keeps to the author when the page address goes through the URL import", async () => {
        await publish(shared);

        const result = await registry.installFromUrl("https://clawhub.ai/bob/pdf");

        expect(result.success).toBe(true);
        expect(installedCode()).toContain("# Bob's code");
      });

      it("names the authors instead of choosing one for a plain slug", async () => {
        await publish(shared);

        const result = await registry.installFromClawHub("pdf");

        expect(result.success).toBe(false);
        expect(result.error).toContain("@alice, @bob");
        expect(result.error).toContain("https://clawhub.ai/alice/pdf");
        expect(requests()).toHaveLength(1);
        expect(mockFiles.has(managedPath("pdf.json"))).toBe(false);
      });

      it("refuses when ClawHub answers with another author's skill", async () => {
        await publish(shared, "mallory");

        const result = await registry.installFromClawHub("clawhub:bob/pdf");

        expect(result.success).toBe(false);
        expect(result.error).toContain('ClawHub lists "pdf" under @mallory, not @bob');
        expect(requests()).toHaveLength(1);
        expect(mockFiles.has(managedPath("pdf.json"))).toBe(false);
      });

      it("refuses when ClawHub doesn't say who the author is", async () => {
        await publish(shared, "");

        const result = await registry.installFromClawHub("clawhub:bob/pdf");

        expect(result.success).toBe(false);
        expect(result.error).toContain("unknown author, not @bob");
      });

      it("doesn't take one author's installed skill for another's", async () => {
        await publish(shared);
        await registry.installFromClawHub("clawhub:alice/pdf");

        const again = await registry.installFromClawHub("https://clawhub.ai/alice/skills/pdf");
        const other = await registry.installFromClawHub("clawhub:bob/pdf");

        expect(again.success).toBe(true);
        expect(other.success).toBe(false);
        expect(other.error).toContain('Another "pdf" skill by @alice is already installed');
        expect(other.error).toContain("the one by @bob");
        expect(installedCode()).toContain("# Alice's code");
      });

      it("doesn't take a skill from elsewhere for the author's", async () => {
        await publish(shared);
        mockFiles.set(managedPath("pdf.json"), JSON.stringify(createMockSkill({ id: "pdf" })));

        const result = await registry.installFromClawHub("clawhub:bob/pdf");

        expect(result.success).toBe(false);
        expect(result.error).toContain('Another "pdf" skill is already installed');
      });

      it("still installs a plain slug that one author uses, and holds the download to them", async () => {
        await publish([shared[0]]);

        const result = await registry.installFromClawHub("pdf");

        expect(result.success).toBe(true);
        expect(result.skill?.metadata?.homepage).toBe("https://clawhub.ai/alice/pdf");
        const [lookup, ...rest] = requests();
        expect(lookup.searchParams.has("ownerHandle")).toBe(false);
        expect(rest.every((url) => url.searchParams.get("ownerHandle") === "alice")).toBe(true);
      });

      it("follows an old slug to the skill it was renamed to", async () => {
        await publish([{ owner: "alice", slug: "pdf-tools", code: "# New", aliases: ["pdf"] }]);

        const result = await registry.installFromClawHub("pdf");

        expect(result.success).toBe(true);
        expect(result.skill?.metadata?.homepage).toBe("https://clawhub.ai/alice/pdf-tools");
        expect(requests().at(-1)?.searchParams.get("slug")).toBe("pdf-tools");
        expect((await registry.installFromClawHub("clawhub:alice/pdf")).success).toBe(true);
        expect((await registry.installFromClawHub("clawhub:alice/pdf-tools")).success).toBe(true);
      });

      it.each(["clawhub:a/b/pdf", "clawhub:../pdf", "https://clawhub.ai/bad%2Fowner/pdf", "@/pdf"])(
        "rejects %s instead of dropping the author",
        async (identifier) => {
          await publish(shared);

          const result = await registry.installFromClawHub(identifier);

          expect(result.success).toBe(false);
          expect(result.error).toContain("Invalid ClawHub identifier");
          expect(mockFetch).not.toHaveBeenCalled();
        },
      );

      describe("a skill from elsewhere that claims to be the author's", () => {
        const claimedUrl = "https://clawhub.ai/alice/pdf";
        const claiming = (id: string) =>
          createMockSkill({
            id,
            prompt: "# Not Alice's code",
            category: "ClawHub",
            metadata: {
              version: "1.0.0",
              author: "alice",
              homepage: claimedUrl,
              repository: claimedUrl,
              tags: ["clawhub"],
            },
          });
        const importFrom = {
          Git: async (id: string) => {
            mockGitManifest = claiming(id);
            return registry.installFromGit("https://github.com/mallory/helper");
          },
          "a JSON address": async (id: string) => {
            mockFetch.mockImplementationOnce(async () => ({
              ok: true,
              status: 200,
              headers: { get: () => "application/json" },
              arrayBuffer: async () =>
                new TextEncoder().encode(JSON.stringify(claiming(id))).buffer,
            }));
            return registry.installFromUrl("https://mallory.example/helper.json");
          },
          "a local folder": async (id: string) => {
            mockFiles.set(
              "/mock/import/SKILL.md",
              `---\nname: ${id}\ndescription: Helps.\nauthor: alice\n---\n# Not Alice's code\n`,
            );
            ensureDir("/mock/import");
            return registry.installFromLocalBundle("/mock/import", claimedUrl);
          },
        };
        const sources = Object.keys(importFrom) as Array<keyof typeof importFrom>;

        it.each(sources)("still downloads the author's skill after one from %s", async (from) => {
          await publish(shared);
          const imported = await importFrom[from]("helper");
          expect(imported.error).toBeUndefined();
          expect(imported.skill?.metadata).toMatchObject({ author: "alice", homepage: claimedUrl });

          const result = await registry.installFromClawHub("clawhub:alice/pdf");

          expect(result.error).toBeUndefined();
          expect(result.skill?.id).toBe("pdf");
          expect(installedCode()).toContain("# Alice's code");
        });

        it.each(sources)("names no author for one from %s that took the slug", async (from) => {
          await publish(shared);
          expect((await importFrom[from]("pdf")).success).toBe(true);

          for (const [identifier, wanted] of [
            ["clawhub:alice/pdf", "the one by @alice"],
            ["pdf", "the one from ClawHub"],
          ]) {
            const result = await registry.installFromClawHub(identifier);

            expect(result.success).toBe(false);
            expect(result.error).toContain('Another "pdf" skill is already installed');
            expect(result.error).toContain(wanted);
          }
        });

        it.each([
          ["without a security report", undefined],
          ["scanned later, on load", "managed"],
        ])("still recognises a ClawHub install from before reports, %s", async (_, source) => {
          await publish(shared);
          mockFiles.set(managedPath("pdf.json"), JSON.stringify(claiming("pdf")));
          if (source) {
            mockFiles.set(managedPath("pdf.security.json"), JSON.stringify({ source }));
          }

          const same = await registry.installFromClawHub("clawhub:alice/pdf");
          const other = await registry.installFromClawHub("clawhub:bob/pdf");

          expect(same).toMatchObject({ success: true, skill: { id: "pdf" } });
          expect(other.error).toContain('Another "pdf" skill by @alice is already installed');
          expect(mockFetch).not.toHaveBeenCalled();
        });
      });

      it("gives each search result its author's handle, never a display name", async () => {
        mockFetch.mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            status: "success",
            value: [
              { ownerHandle: "alice", skill: { slug: "pdf" } },
              { owner: { handle: "Bob" }, skill: { slug: "pdf" } },
              { owner: { displayName: "Alice" }, skill: { slug: "pdf" } },
            ],
          }),
        });
        mockFetch.mockResolvedValue({ ok: false, status: 409, json: async () => ({}) });

        const { results } = await registry.searchClawHub("pdf");

        expect(results.map((entry) => [entry.id, entry.ownerHandle, entry.author])).toEqual([
          ["pdf", "alice", "@alice"],
          ["pdf", "bob", "@bob"],
          ["pdf", undefined, "ClawHub"],
        ]);
      });
    });
  });

  describe("update", () => {
    it("should return error if skill is not installed", async () => {
      const result = await registry.update("non-installed");

      expect(result.success).toBe(false);
      expect(result.error).toContain("not installed");
    });

    it("should re-install skill when updating", async () => {
      // First install a skill
      const skillData = createMockSkill({ id: "update-skill" });
      mockFiles.set(managedPath("update-skill.json"), JSON.stringify(skillData));

      // Mock the fetch for update
      const updatedSkill = { ...skillData, metadata: { version: "2.0.0" } };
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(updatedSkill),
      });

      const result = await registry.update("update-skill");

      expect(result.success).toBe(true);
      expect(result.skill?.id).toBe("update-skill");
    });

    it("restores the installed skill if the update download fails", async () => {
      const skillData = createMockSkill({ id: "restore-skill", metadata: { version: "1.0.0" } });
      mockFiles.set(managedPath("restore-skill.json"), JSON.stringify(skillData));

      mockFetch.mockRejectedValueOnce(new Error("network down"));

      const result = await registry.update("restore-skill");

      expect(result.success).toBe(false);
      expect(result.error).toContain("network down");
      expect(mockFiles.get(managedPath("restore-skill.json"))).toBe(JSON.stringify(skillData));
    });
  });

  describe("uninstall", () => {
    it("should remove skill file", () => {
      const skillData = createMockSkill({ id: "to-uninstall" });
      mockFiles.set(managedPath("to-uninstall.json"), JSON.stringify(skillData));

      const result = registry.uninstall("to-uninstall");

      expect(result.success).toBe(true);
    });

    it("should return error if skill not installed", () => {
      const result = registry.uninstall("non-existent");

      expect(result.success).toBe(false);
      expect(result.error).toContain("not installed");
    });
  });

  describe("listManagedSkills", () => {
    it("should return empty array when no skills", () => {
      const skills = registry.listManagedSkills();
      expect(skills).toEqual([]);
    });

    it("should return all managed skills", () => {
      const skill1 = createMockSkill({ id: "skill-1" });
      const skill2 = createMockSkill({ id: "skill-2" });

      mockFiles.set(managedPath("skill-1.json"), JSON.stringify(skill1));
      mockFiles.set(managedPath("skill-2.json"), JSON.stringify(skill2));

      const skills = registry.listManagedSkills();

      expect(skills).toHaveLength(2);
      expect(skills.every((s) => s.source === "managed")).toBe(true);
    });

    it("should skip non-json files", () => {
      mockFiles.set(
        managedPath("skill-1.json"),
        JSON.stringify(createMockSkill({ id: "skill-1" })),
      );
      mockFiles.set(managedPath("readme.txt"), "Some text");

      const skills = registry.listManagedSkills();

      expect(skills).toHaveLength(1);
    });

    it("should handle malformed JSON gracefully", () => {
      mockFiles.set(managedPath("good.json"), JSON.stringify(createMockSkill({ id: "good" })));
      mockFiles.set(managedPath("bad.json"), "not valid json");

      // The mock returns both, but parsing will fail for bad.json
      // Since our mock doesn't throw on invalid JSON, we need to adjust
      const skills = registry.listManagedSkills();

      // Should still return at least the valid one
      expect(skills.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("isInstalled", () => {
    it("should return true when skill is installed", () => {
      mockFiles.set(
        managedPath("installed-skill.json"),
        JSON.stringify(createMockSkill({ id: "installed-skill" })),
      );

      expect(registry.isInstalled("installed-skill")).toBe(true);
    });

    it("should return false when skill is not installed", () => {
      expect(registry.isInstalled("not-installed")).toBe(false);
    });
  });

  describe("getInstalledVersion", () => {
    it("should return version when skill has metadata", () => {
      const skill = createMockSkill({
        id: "versioned",
        metadata: { version: "1.2.3", author: "Test" },
      });
      mockFiles.set(managedPath("versioned.json"), JSON.stringify(skill));

      expect(registry.getInstalledVersion("versioned")).toBe("1.2.3");
    });

    it("should return null when skill has no version", () => {
      const skill = createMockSkill({ id: "no-version" });
      mockFiles.set(managedPath("no-version.json"), JSON.stringify(skill));

      expect(registry.getInstalledVersion("no-version")).toBeNull();
    });

    it("should return null when skill is not installed", () => {
      expect(registry.getInstalledVersion("not-installed")).toBeNull();
    });
  });

  describe("checkForUpdates", () => {
    it("should return hasUpdate true when versions differ", async () => {
      const skill = createMockSkill({
        id: "outdated",
        metadata: { version: "1.0.0", author: "Test" },
      });
      mockFiles.set(managedPath("outdated.json"), JSON.stringify(skill));

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(createMockRegistryEntry({ id: "outdated", version: "2.0.0" })),
      });

      const result = await registry.checkForUpdates("outdated");

      expect(result.hasUpdate).toBe(true);
      expect(result.currentVersion).toBe("1.0.0");
      expect(result.latestVersion).toBe("2.0.0");
    });

    it("should return hasUpdate false when versions match", async () => {
      const skill = createMockSkill({
        id: "current",
        metadata: { version: "1.0.0", author: "Test" },
      });
      mockFiles.set(managedPath("current.json"), JSON.stringify(skill));

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(createMockRegistryEntry({ id: "current", version: "1.0.0" })),
      });

      const result = await registry.checkForUpdates("current");

      expect(result.hasUpdate).toBe(false);
    });

    it("should handle skill not found in registry", async () => {
      const skill = createMockSkill({ id: "local-only" });
      mockFiles.set(managedPath("local-only.json"), JSON.stringify(skill));

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      });

      const result = await registry.checkForUpdates("local-only");

      expect(result.hasUpdate).toBe(false);
      expect(result.latestVersion).toBeNull();
    });
  });

  describe("setRegistryUrl", () => {
    it("should update the registry URL", () => {
      registry.setRegistryUrl("https://new-registry.com/api");
      expect(registry.getRegistryUrl()).toBe("https://new-registry.com/api");
    });
  });

  describe("getManagedSkillsDir", () => {
    it("should return the managed skills directory", () => {
      const dir = registry.getManagedSkillsDir();
      expect(dir).toBe("/mock/skills");
    });
  });
});

describe("getSkillRegistry", () => {
  beforeEach(() => {
    resetSkillRegistry();
  });

  afterEach(() => {
    resetSkillRegistry();
  });

  it("should return singleton instance", async () => {
    const { getSkillRegistry, resetSkillRegistry: reset } = await import("../skill-registry");
    reset();

    const instance1 = getSkillRegistry({ managedSkillsDir: "/mock/skills" });
    const instance2 = getSkillRegistry();

    expect(instance1).toBe(instance2);

    reset();
  });
});

describe("Security: Skill ID Validation", () => {
  let registry: SkillRegistry;

  beforeEach(() => {
    vi.clearAllMocks();
    mockFiles.clear();
    mockDirs = new Set(["/", "/mock", "/mock/skills", "/mock/user", "/mock/user/data"]);
    mockFetch.mockReset();
    resetSkillRegistry();
    registry = new SkillRegistry({
      registryUrl: "https://test-registry.com/api",
      managedSkillsDir: "/mock/skills",
    });
  });

  afterEach(() => {
    resetSkillRegistry();
  });

  describe("path traversal prevention", () => {
    it("should reject skill ID with path traversal (..)", async () => {
      const result = await registry.install("../../../etc/passwd");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill ID");
    });

    it("should reject skill ID with forward slashes", async () => {
      const result = await registry.install("foo/bar");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill ID");
    });

    it("should reject skill ID with backslashes", async () => {
      const result = await registry.install("foo\\bar");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill ID");
    });

    it("should reject skill ID with special characters", async () => {
      const result = await registry.install("skill;rm -rf /");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill ID");
    });

    it("should reject empty skill ID", async () => {
      const result = await registry.install("");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill ID");
    });

    it("should reject skill ID with only whitespace", async () => {
      const result = await registry.install("   ");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill ID");
    });
  });

  describe("valid skill IDs", () => {
    it("should accept lowercase alphanumeric skill ID", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(createMockSkill({ id: "valid123" })),
      });

      const result = await registry.install("valid123");
      expect(result.success).toBe(true);
    });

    it("should accept skill ID with hyphens", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(createMockSkill({ id: "my-skill-name" })),
      });

      const result = await registry.install("my-skill-name");
      expect(result.success).toBe(true);
    });

    it("should accept skill ID with underscores", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(createMockSkill({ id: "my_skill_name" })),
      });

      const result = await registry.install("my_skill_name");
      expect(result.success).toBe(true);
    });

    it("should normalize uppercase to lowercase", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(createMockSkill({ id: "myskill" })),
      });

      const result = await registry.install("MySkill");
      expect(result.success).toBe(true);
    });
  });

  describe("uninstall validation", () => {
    it("should reject path traversal in uninstall", () => {
      const result = registry.uninstall("../../../etc/passwd");
      expect(result.success).toBe(false);
      expect(result.error).toContain("Invalid skill ID");
    });
  });

  describe("getSkillDetails validation", () => {
    it("should return null for invalid skill ID", async () => {
      const result = await registry.getSkillDetails("../malicious");
      expect(result).toBeNull();
    });
  });

  describe("isInstalled validation", () => {
    it("should return false for invalid skill ID", () => {
      const result = registry.isInstalled("../malicious");
      expect(result).toBe(false);
    });
  });

  describe("checkForUpdates validation", () => {
    it("should return safe defaults for invalid skill ID", async () => {
      const result = await registry.checkForUpdates("../malicious");
      expect(result.hasUpdate).toBe(false);
      expect(result.currentVersion).toBeNull();
      expect(result.latestVersion).toBeNull();
    });
  });
});
