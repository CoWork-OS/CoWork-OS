/**
 * The film's files on a server and here. Both sides are compared by content, together with what
 * was the same when files were last copied, so it is known on which side a file changed. A copy
 * is never written over a change the other side made, unless the person says so.
 */
import { createHash, randomUUID } from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import type { GpuMachine } from "../../../shared/gpu-machines";
import {
  isFilmProject,
  STUDIO_LIMITS,
  type StudioProject,
  type StudioPullResult,
  type StudioRemoteFile,
  type StudioRemoteFiles,
} from "../../../shared/studio";
import { OUTPUT_EXTENSIONS, outputPath, TEXT_OUTPUT_EXTENSIONS } from "../projects/output-files";
import { workFolderFor } from "../../gpu-machines/remote";
import type { RemoteRunner } from "../../gpu-machines/ssh";
import type { FilmPort } from "../contracts";
import {
  fetchFiles,
  ambiguousRemotePaths,
  filesThere,
  mayHoldKeys,
  listLocalFiles,
  localManifest,
  portable,
  putFiles,
  remoteManifest,
  type FileFacts,
} from "../machines/remote-files";
import { withSentRecord, type SentSums } from "../machines/sent-record";

/** Code, notes and settings. Frames and videos come back through render jobs and `submit`. */
const TEXT_EXTENSIONS =
  "py md txt json jsonl toml yaml yml ini cfg csv tsv sh c h cc cpp hpp cxx cu cuh glsl vert frag comp metal osl js mjs cjs ts tsx jsx html css svg rs go cmake make mk tex srt vtt obj mtl usda".split(
    " ",
  );
const PROJECT_TEXT_EXTENSIONS = [...new Set([...TEXT_EXTENSIONS, ...TEXT_OUTPUT_EXTENSIONS])];
const MAX_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_LISTED = 2_000;
const MAX_PATHS = 2_000;
const MAX_SUBMITTED_BYTES = 8 * 1024 ** 3;
const SUBMITTED = /\.(?:mp4|mov|webm|mkv|png|jpe?g|webp|tiff?|exr|dpx|gif)$/i;

/** Where the film lies on the server. */
export interface FilmPlace {
  folder: string;
  relativeTo: "base" | "home";
}

/** The seat's own folder below the home folder, or the film's folder where jobs run too. */
export function filmPlace(film: StudioProject, folder: string | undefined): FilmPlace {
  const given = (folder ?? "").trim().replace(/^~\/+/, "").replace(/\/+$/, "");
  if (!given || given === "~") return { folder: workFolderFor(film.id), relativeTo: "base" };
  const parts = given.split("/");
  if (
    given.length > 500 ||
    given.startsWith("/") ||
    given.startsWith("-") ||
    /[\p{Cc}\\]/u.test(given) ||
    parts.some((part) => !part || part.startsWith(".") || part.startsWith("~"))
  ) {
    throw new Error(
      "The agent's folder must be below the home folder on the server, such as ~/projects/foundry.",
    );
  }
  return { folder: given, relativeTo: "home" };
}

/** A name from the window or an agent, or null when it is hidden or leads elsewhere. */
function cleanPath(value: string): string | null {
  const name = value.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  const parts = name.split("/");
  const bad = parts.some((part) => !part || part.startsWith("."));
  return bad || name.length > 1_000 || /[\p{Cc}\\:]/u.test(name) ? null : name;
}

/** Files changed on both sides can stay on the list for good, so they must not fill it. */
export function firstFiles(files: StudioRemoteFile[]): StudioRemoteFiles {
  if (files.length <= MAX_LISTED) return { files, more: 0 };
  const isBoth = ({ change }: StudioRemoteFile) => Number(change === "both");
  return {
    files: files.toSorted((a, b) => isBoth(a) - isBoth(b)).slice(0, MAX_LISTED),
    more: files.length - MAX_LISTED,
  };
}

export class ServerFilmFiles {
  constructor(private readonly deps: { run: RemoteRunner; films: FilmPort; dataDir: string }) {}

  push(
    film: StudioProject,
    machine: GpuMachine,
    place: FilmPlace,
    paths: string[],
    signal?: AbortSignal,
  ): Promise<{ files: number; bytes: number; skipped: string[] }> {
    return this.inOrder(film, machine, place, async (record) => {
      const root = await this.deps.films.projectPath(film);
      if (!isFilmProject(film) && paths.length === 0)
        throw new Error("Choose project paths to send.");
      // A file chosen by itself goes by the same name as one that is found in its folder.
      const names = paths.length > 0 ? [...new Set(requirePaths(paths).map(portable))] : undefined;
      const here = new Map<string, FileFacts>();
      const skipped: string[] = [];
      const omitted = new Set<string>();
      // Enumerate from the film root even for a selected subfolder. That way a parent
      // named "secrets" is checked too, and the window can show what stayed here.
      const addFolder = async (folder: string) => {
        const listed = await listLocalFiles(root, [folder], signal);
        skipped.push(...listed.skipped);
        const found = await localManifest(root, {
          names: listed.files.filter((name) => cleanPath(name) === name),
          maxBytesPerFile: MAX_TEXT_BYTES,
          extensions: isFilmProject(film) ? TEXT_EXTENSIONS : PROJECT_TEXT_EXTENSIONS,
          signal,
        });
        if (!isFilmProject(film)) {
          for (const name of listed.files) {
            if (!found.has(name)) omitted.add(name);
          }
        }
        for (const [name, facts] of found) here.set(name, facts);
      };
      if (names) {
        for (const name of names) {
          if (!isFilmProject(film) && name.split("/").some((part) => mayHoldKeys(part))) {
            skipped.push(name);
            continue;
          }
          await this.deps.films.pathInProject(film, name);
          const isFolder = (await fs.stat(path.join(root, name)).catch(() => null))?.isDirectory();
          if (isFolder) {
            await addFolder(name);
            continue;
          }
          // The person chose this particular file, including its type and size.
          const found = await localManifest(root, { names: [name], signal });
          if (found.size === 0) skipped.push(`${name} (can't be sent)`);
          for (const [child, facts] of found) here.set(child, facts);
        }
      } else {
        await addFolder(".");
      }
      // An explicit choice can include a file that a containing folder left out.
      for (const name of omitted) {
        if (!here.has(name)) skipped.push(name);
      }
      const { there, unread, namesThere, ambiguous } = await filesThere(this.deps.run, machine, {
        ...place,
        names: [...here.keys()],
        signal,
      });
      const send: string[] = [];
      for (const [name, facts] of here) {
        const theirs = namesThere.get(name) ?? name;
        const other = there.get(theirs);
        if (ambiguous.has(name)) skipped.push(`${name} (multiple spellings on the server)`);
        else if (unread.has(theirs)) skipped.push(`${name} (could not be compared on the server)`);
        else if (other?.sha256 === facts.sha256) record[name] = facts.sha256;
        // Someone worked on it there since the last copy, or we don't know: keep that work.
        else if (other && other.sha256 !== record[name]) skipped.push(`${name} (changed there)`);
        else send.push(name);
      }
      if (send.length === 0) return { files: 0, bytes: 0, skipped };
      const sent = await putFiles(this.deps.run, machine, {
        root,
        paths: send,
        before: there,
        namesThere,
        ...place,
        signal,
      });
      for (const name of send) {
        const facts = here.get(name);
        if (facts && !sent.skipped.includes(name)) record[name] = facts.sha256;
      }
      return {
        files: sent.files,
        bytes: sent.bytes,
        skipped: [...skipped, ...sent.skipped],
      };
    });
  }

  list(
    film: StudioProject,
    machine: GpuMachine,
    place: FilmPlace,
    signal?: AbortSignal,
  ): Promise<StudioRemoteFiles> {
    return this.inOrder(film, machine, place, async (record) => {
      const there = await remoteManifest(this.deps.run, machine, {
        ...place,
        maxBytesPerFile: isFilmProject(film) ? MAX_TEXT_BYTES : STUDIO_LIMITS.outputBytes,
        extensions: isFilmProject(film)
          ? TEXT_EXTENSIONS
          : [...new Set([...TEXT_EXTENSIONS, ...OUTPUT_EXTENSIONS])],
        signal,
      });
      const names = [...there.keys()].filter(
        (name) =>
          cleanPath(name) === name &&
          (isFilmProject(film) || !name.split("/").some((part) => mayHoldKeys(part))),
      );
      const ambiguous = await ambiguousRemotePaths(this.deps.run, machine, {
        ...place,
        names,
        signal,
      });
      const here = await localManifest(await this.deps.films.projectPath(film), {
        names: names.filter((name) => !ambiguous.has(portable(name))),
        signal,
      });
      const files: StudioRemoteFile[] = [];
      for (const name of names.sort()) {
        const facts = there.get(name);
        const local = here.get(name);
        if (!facts) continue;
        const key = portable(name);
        if (ambiguous.has(key)) {
          // Neither spelling is the shared base, even if one matches the local copy.
          files.push({ path: name, bytes: facts.bytes, change: "both" });
          continue;
        }
        if (local?.sha256 === facts.sha256) {
          record[key] = facts.sha256;
          continue;
        }
        // Unchanged there since the last copy: what differs is the work done here.
        if (local && record[key] === facts.sha256) continue;
        const change = !local ? "new" : local.sha256 === record[key] ? "changed" : "both";
        files.push({ path: name, bytes: facts.bytes, change });
      }
      return firstFiles(files);
    });
  }

  pull(
    film: StudioProject,
    machine: GpuMachine,
    place: FilmPlace,
    paths: string[],
    replace: boolean,
    signal?: AbortSignal,
    reviewId?: string,
  ): Promise<StudioPullResult> {
    return this.inOrder(film, machine, place, async (record) => {
      const names = requirePaths(paths);
      const root = await this.deps.films.projectPath(film);
      for (const name of names) await this.deps.films.pathInProject(film, name);
      if (
        !isFilmProject(film) &&
        names.some((name) => name.split("/").some((part) => mayHoldKeys(part)))
      )
        throw new Error("Choose project files without private settings or keys.");
      const ambiguous = await ambiguousRemotePaths(this.deps.run, machine, {
        ...place,
        names,
        signal,
      });
      if (ambiguous.size) {
        throw new Error(
          `${[...ambiguous][0]} has multiple spellings on the server. Rename one of them before copying. Nothing was replaced.`,
        );
      }
      const there = await remoteManifest(this.deps.run, machine, {
        ...place,
        names,
        signal,
        ...(!isFilmProject(film)
          ? {
              maxBytesPerFile: STUDIO_LIMITS.outputBytes,
              extensions: [...new Set([...TEXT_EXTENSIONS, ...OUTPUT_EXTENSIONS])],
            }
          : {}),
      });
      const here = await localManifest(root, { names, signal });
      // The confirmation belongs to the exact conflicts the person saw. A new local save,
      // a different server result or one missing file invalidates the whole selection.
      const review = (selection: string[]) => {
        const versions = [...selection]
          .sort()
          .map((name) => [name, here.get(name)?.sha256, there.get(name)?.sha256]);
        if (versions.some(([, local, remote]) => !local || !remote)) return undefined;
        return createHash("sha256")
          .update(
            JSON.stringify([film.id, root, machine.id, place.relativeTo, place.folder, versions]),
          )
          .digest("hex");
      };
      if (replace && (!reviewId || review(names) !== reviewId)) {
        throw new Error(
          "The files changed since the last comparison. Nothing was replaced. Select the files and review the changes again.",
        );
      }
      const incomplete = names.filter((name) => !there.has(name));
      const conflicts: string[] = [];
      let changedDuringCopy = false;
      const result = (files: number) => ({
        files,
        conflicts,
        ...(incomplete.length ? { incomplete } : {}),
        ...(conflicts.length && !changedDuringCopy ? { reviewId: review(conflicts) } : {}),
      });
      const wanted: Array<{ path: string; replaces?: string } & FileFacts> = [];
      for (const [name, facts] of there) {
        const local = here.get(name);
        if (local?.sha256 === facts.sha256) record[portable(name)] = facts.sha256;
        else if (!local) wanted.push({ path: name, ...facts });
        else if (replace || local.sha256 === record[portable(name)]) {
          wanted.push({ path: name, ...facts, replaces: local.sha256 });
        } else conflicts.push(name);
      }
      if (wanted.length === 0) return result(0);
      // They wait outside the film until all of them are complete and checked.
      const staging = path.join(this.deps.dataDir, "incoming", randomUUID());
      let files = 0;
      try {
        const { written } = await fetchFiles(this.deps.run, machine, {
          ...place,
          files: wanted.map(({ path: name, bytes, sha256 }) => ({ path: name, bytes, sha256 })),
          targetRoot: staging,
          signal,
        });
        const arrived = new Set(written);
        for (const file of wanted) {
          if (!arrived.has(file.path)) {
            incomplete.push(file.path);
            continue;
          }
          const target = await this.deps.films.pathInProject(film, file.path);
          const source = path.join(staging, file.path);
          if (await this.place(root, source, target, file)) {
            record[portable(file.path)] = file.sha256;
            files += 1;
          } else {
            changedDuringCopy = true;
            conflicts.push(file.path);
          }
        }
        const lost = wanted.length - arrived.size;
        if (lost > 0 && files === 0) {
          throw new Error("The files changed on the server while they were copied. Try again.");
        }
      } finally {
        await fs.rm(staging, { recursive: true, force: true });
      }
      if (files > 0 && isFilmProject(film)) this.deps.films.refreshProgress(film.id);
      return result(files);
    });
  }

  /** Copies one finished file here for review. Throws what the agent should read. */
  async bring(
    film: StudioProject,
    machine: GpuMachine,
    place: FilmPlace,
    given: string,
    signal?: AbortSignal,
    document = !isFilmProject(film),
  ): Promise<{ path: string; digest: string }> {
    const name = document ? outputPath(given) : cleanPath(given);
    if (!name || (!document && !SUBMITTED.test(name))) {
      throw new Error(
        "Name one finished picture or video, relative to the film's folder, such as out/s3.mp4.",
      );
    }
    // On Linux another spelling of the same letters is another file.
    const there = document ? given.trim().replace(/^(?:\.\/)+/, "") : name;
    await this.deps.films.pathInProject(film, name);
    const root = await this.deps.films.projectPath(film);
    const facts = (
      await remoteManifest(this.deps.run, machine, { ...place, names: [there], signal })
    ).get(there);
    if (!facts || facts.bytes === 0) {
      throw new Error(`There is no finished file ${name} in the project folder on this server.`);
    }
    if (document && facts.bytes > STUDIO_LIMITS.outputBytes)
      throw new Error("Submit a file of at most 64 MiB.");
    if (facts.bytes > MAX_SUBMITTED_BYTES) throw new Error(`${name} is larger than 8 GB.`);
    const taken = await fs.lstat(path.join(root, name)).catch(() => null);
    if (taken) {
      const local = (await localManifest(root, { names: [name], signal })).get(name);
      if (local?.sha256 === facts.sha256) return { path: name, digest: facts.sha256 };
      throw new Error(
        `The local computer already has another file named ${name}, and CoWork OS does not replace it. Save yours under a new name and submit that.`,
      );
    }
    const { written } = await fetchFiles(this.deps.run, machine, {
      ...place,
      files: [{ path: there, ...facts }],
      targetRoot: root,
      signal,
    });
    if (!written.includes(there)) {
      throw new Error(
        `${name} changed while it was copied. Wait until it is finished, then submit it again.`,
      );
    }
    return { path: name, digest: facts.sha256 };
  }

  /** Puts a checked file into the film. False when the one there changed in the meantime. */
  private async place(
    root: string,
    source: string,
    target: string,
    file: { path: string; replaces?: string },
  ): Promise<boolean> {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const draft = path.join(path.dirname(target), `.cowork-${randomUUID()}.part`);
    try {
      await fs.copyFile(source, draft, fs.constants.COPYFILE_EXCL);
      if (!file.replaces) {
        try {
          // A second name for the same file: unlike a rename, this never replaces anything.
          await fs.link(draft, target);
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
          // Drives formatted for Windows have no second names.
          if (await fs.lstat(target).catch(() => null)) return false;
        }
        await fs.rename(draft, target);
        return true;
      }
      const now = (await localManifest(root, { names: [file.path] })).get(file.path);
      if (now?.sha256 !== file.replaces) return false;
      await fs.rename(draft, target);
      return true;
    } finally {
      await fs.rm(draft, { force: true });
    }
  }

  private inOrder<T>(
    film: StudioProject,
    machine: GpuMachine,
    place: FilmPlace,
    work: (record: SentSums) => Promise<T>,
  ): Promise<T> {
    const where = { filmId: film.id, machineId: machine.id, ...place };
    return withSentRecord(this.deps.dataDir, where, work);
  }
}

function requirePaths(paths: string[]): string[] {
  if (paths.length === 0) throw new Error("Choose at least one file.");
  if (paths.length > MAX_PATHS) throw new Error(`Choose up to ${MAX_PATHS} files at a time.`);
  return [
    ...new Set(
      paths.map((value) => {
        const name = cleanPath(value);
        if (!name) throw new Error(`${value.slice(0, 200)} can't be copied.`);
        return name;
      }),
    ),
  ];
}
