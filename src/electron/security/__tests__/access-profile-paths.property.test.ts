import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccessFilesystemRule } from "../../../shared/access-profiles";
import type { Workspace } from "../../../shared/types";
import {
  type AccessFilesystemOperation,
  evaluateWorkspaceFilesystemAccess,
  isAccessPathWithin,
} from "../access-profile-paths";

/*
 * Property tests for the filesystem boundary. They generate folder names that
 * hand-written containment checks get wrong: names that begin with two dots
 * (`..env`), other letter cases, and decomposed Unicode, which APFS (macOS)
 * and NTFS (Windows) treat as the same folder.
 */

const FOLDS_CASE = process.platform === "darwin" || process.platform === "win32";
const FOLDS_UNICODE = process.platform === "darwin";

const NFC_CAFE = "café".normalize("NFC");
const NFD_CAFE = NFC_CAFE.normalize("NFD");

const OPERATIONS: AccessFilesystemOperation[] = ["read", "write", "delete"];
const NUM_RUNS = 300;

let root = "";
let outsideDir = "";

beforeAll(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-access-prop-")));
  outsideDir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cowork-access-prop-outside-")),
  );
  // `secret` exists on disk; `future` and `café` do not, so their spelling is
  // never corrected by realpath.
  fs.mkdirSync(path.join(root, "secret"));
});

afterAll(() => {
  for (const target of [root, outsideDir]) {
    if (target) fs.rmSync(target, { recursive: true, force: true });
  }
});

function workspaceWith(permissions: Partial<Workspace["permissions"]>): Workspace {
  return {
    id: "workspace-prop",
    name: "Workspace",
    path: root,
    permissions: {
      read: true,
      write: true,
      delete: false,
      shell: false,
      network: false,
      unrestrictedFileAccess: false,
      allowedPaths: [],
      ...permissions,
    },
    createdAt: 0,
  };
}

/** Other spellings the platform's default filesystem treats as the same name. */
function sameFolderSpellings(name: string): string[] {
  const spellings = new Set([name]);
  if (FOLDS_CASE) {
    spellings.add(name.toUpperCase());
    spellings.add(name.charAt(0).toUpperCase() + name.slice(1));
  }
  if (FOLDS_UNICODE) {
    const caseSpellings = Array.from(spellings);
    for (const spelling of caseSpellings) {
      spellings.add(spelling.normalize("NFD"));
      spellings.add(spelling.normalize("NFC"));
    }
  }
  return [...spellings];
}

/** Reference containment: compare resolved path segments, folded like the platform's filesystem. */
function referenceInside(parentPath: string, candidatePath: string): boolean {
  const fold = (segment: string) =>
    FOLDS_UNICODE
      ? segment.normalize("NFC").toLowerCase()
      : FOLDS_CASE
        ? segment.toLowerCase()
        : segment;
  const parent = path.resolve(parentPath).split(path.sep).filter(Boolean).map(fold);
  const candidate = path.resolve(candidatePath).split(path.sep).filter(Boolean).map(fold);
  return (
    parent.length <= candidate.length && parent.every((segment, i) => segment === candidate[i])
  );
}

/** A path segment that never leaves its parent. */
const insideSegment = fc.oneof(
  fc.constantFrom("..env", "..git", "...", "..cache", "a", "B", "x.txt", NFC_CAFE, NFD_CAFE),
  fc.stringMatching(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,7}$/),
);
const anySegment = fc.oneof(
  insideSegment,
  fc.constantFrom("..", ".", "secret", "Secret", "SECRET", "future", "Future"),
);

const permissionsArb = fc.record({
  read: fc.boolean(),
  write: fc.boolean(),
  delete: fc.boolean(),
  unrestrictedFileAccess: fc.boolean(),
});
const operationArb = fc.constantFrom(...OPERATIONS);

function positiveRulesArb(): fc.Arbitrary<AccessFilesystemRule[]> {
  return fc.array(
    fc.record({
      path: fc.constantFrom(
        root,
        path.join(root, "secret"),
        path.join(root, "future"),
        path.join(root, NFC_CAFE),
        outsideDir,
      ),
      access: fc.constantFrom<"read" | "write">("read", "write"),
    }),
    { maxLength: 3 },
  );
}

describe("isAccessPathWithin", () => {
  it("agrees with a segment-by-segment reference for generated paths", async () => {
    await fc.assert(
      fc.property(fc.array(anySegment, { maxLength: 5 }), (segments) => {
        const candidate = path.join(root, ...segments);
        expect(isAccessPathWithin(root, candidate)).toBe(referenceInside(root, candidate));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("keeps a child whose name begins with two dots inside its parent", () => {
    expect(isAccessPathWithin(root, path.join(root, "..env"))).toBe(true);
    expect(isAccessPathWithin(root, path.join(root, "..", path.basename(root)))).toBe(true);
    expect(isAccessPathWithin(root, `${root}-sibling`)).toBe(false);
    expect(isAccessPathWithin(root, path.join(root, ".."))).toBe(false);
  });
});

describe("evaluateWorkspaceFilesystemAccess", () => {
  it("a deny rule wins for every spelling of the denied folder and every other grant", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom("secret", "future", NFC_CAFE).chain((denied) =>
          fc.record({
            denied: fc.constant(denied),
            spelling: fc.constantFrom(...sameFolderSpellings(denied)),
          }),
        ),
        fc.array(insideSegment, { maxLength: 3 }),
        permissionsArb,
        positiveRulesArb(),
        operationArb,
        fc.boolean(),
        ({ denied, spelling }, tail, permissions, positiveRules, operation, approved) => {
          const workspace = workspaceWith({
            ...permissions,
            accessFilesystemRules: [
              ...positiveRules,
              { path: path.join(root, denied), access: "deny" },
            ],
          });
          const target = path.join(root, spelling, ...tail);
          expect(
            evaluateWorkspaceFilesystemAccess(workspace, target, operation, {
              externalApprovalGranted: approved,
            }),
          ).toMatchObject({ decision: "deny", reason: "profile_filesystem_denied" });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("protected locations stay protected under any folder and any write grant or approval", async () => {
    await fc.assert(
      fc.property(
        fc.array(insideSegment, { maxLength: 2 }),
        fc.constantFrom(
          [".git"],
          [".GIT"],
          [".git", "hooks"],
          [".cowork", "policy"],
          [".Cowork", "Policy"],
          [".cowork", "memory", "transcripts"],
        ),
        fc.array(insideSegment, { maxLength: 2 }),
        permissionsArb,
        fc.boolean(),
        fc.oneof(
          fc.record({
            operation: fc.constant<AccessFilesystemOperation>("write"),
            writeRoots: fc.subarray([true, false]),
          }),
          fc.record({
            operation: fc.constant<AccessFilesystemOperation>("delete"),
            writeRoots: fc.constant([] as boolean[]),
          }),
        ),
        (prefix, location, tail, permissions, approved, { operation, writeRoots }) => {
          const relative = [...prefix, ...location, ...tail];
          fc.pre(relative.map((s) => s.toLowerCase()).join("/") !== ".git/info/exclude");
          const rules: AccessFilesystemRule[] = writeRoots.map((atRoot) => ({
            path: atRoot || prefix.length === 0 ? root : path.join(root, prefix[0]),
            access: "write",
          }));
          const workspace = workspaceWith({ ...permissions, accessFilesystemRules: rules });
          expect(
            evaluateWorkspaceFilesystemAccess(workspace, path.join(root, ...relative), operation, {
              externalApprovalGranted: approved,
            }),
          ).toMatchObject({ decision: "deny", reason: "protected_path" });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("a write rule never grants delete", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom("secret", "future", NFC_CAFE).chain((granted) =>
          fc.record({
            granted: fc.constant(granted),
            spelling: fc.constantFrom(...sameFolderSpellings(granted)),
          }),
        ),
        fc.array(insideSegment, { maxLength: 3 }),
        permissionsArb,
        fc.boolean(),
        ({ granted, spelling }, tail, permissions, approved) => {
          const workspace = workspaceWith({
            ...permissions,
            accessFilesystemRules: [{ path: path.join(root, granted), access: "write" }],
          });
          const target = path.join(root, spelling, ...tail);
          expect(
            evaluateWorkspaceFilesystemAccess(workspace, target, "delete", {
              externalApprovalGranted: approved,
            }).decision,
          ).toBe("deny");
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("a one-shot external approval only changes an outside_workspace denial", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom("inside", "outside"),
        fc.array(anySegment, { maxLength: 3 }),
        permissionsArb,
        positiveRulesArb(),
        operationArb,
        (base, segments, permissions, rules, operation) => {
          const workspace = workspaceWith({ ...permissions, accessFilesystemRules: rules });
          const target = path.join(base === "inside" ? root : outsideDir, ...segments);
          const without = evaluateWorkspaceFilesystemAccess(workspace, target, operation);
          const withApproval = evaluateWorkspaceFilesystemAccess(workspace, target, operation, {
            externalApprovalGranted: true,
          });
          if (without.reason === "outside_workspace") {
            expect(withApproval).toMatchObject({ decision: "allow", reason: "external_approval" });
          } else {
            expect(withApproval).toEqual(without);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Readable regressions for the cases the properties found.
  it("denies a write to a file whose name begins with two dots inside a denied folder", () => {
    const workspace = workspaceWith({
      accessFilesystemRules: [{ path: path.join(root, "secret"), access: "deny" }],
    });
    expect(
      evaluateWorkspaceFilesystemAccess(workspace, path.join(root, "secret", "..env"), "write"),
    ).toMatchObject({ decision: "deny", reason: "profile_filesystem_denied" });
  });

  it("protects a nested .git under a folder whose name begins with two dots", () => {
    const workspace = workspaceWith({});
    expect(
      evaluateWorkspaceFilesystemAccess(
        workspace,
        path.join(root, "..vendor", ".git", "hooks", "pre-commit"),
        "write",
      ),
    ).toMatchObject({ decision: "deny", reason: "protected_path" });
  });

  it.runIf(FOLDS_CASE)(
    "denies another letter case of a denied folder that does not exist yet",
    () => {
      const workspace = workspaceWith({
        accessFilesystemRules: [{ path: path.join(root, "future"), access: "deny" }],
      });
      expect(
        evaluateWorkspaceFilesystemAccess(workspace, path.join(root, "Future", "x.txt"), "write"),
      ).toMatchObject({ decision: "deny", reason: "profile_filesystem_denied" });
    },
  );

  it.runIf(FOLDS_UNICODE)("denies the decomposed spelling of a denied folder name", () => {
    const workspace = workspaceWith({
      accessFilesystemRules: [{ path: path.join(root, NFC_CAFE), access: "deny" }],
    });
    expect(
      evaluateWorkspaceFilesystemAccess(workspace, path.join(root, NFD_CAFE, "x.txt"), "write"),
    ).toMatchObject({ decision: "deny", reason: "profile_filesystem_denied" });
  });
});
