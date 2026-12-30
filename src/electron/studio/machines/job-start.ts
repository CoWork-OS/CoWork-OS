/** What a new job must look like, and sending it the files it needs. */
import * as path from "node:path";
import { z } from "zod";
import { MAX_COMMAND_BYTES, workFolderFor } from "../../gpu-machines/remote";
import type { RemoteRunner } from "../../gpu-machines/ssh";
import { assertRemotePath } from "../../gpu-machines/transfer";
import type { GpuMachine } from "../../../shared/gpu-machines";
import { STUDIO_LIMITS, type StudioJobInput } from "../../../shared/studio";
import { validateInput } from "../../utils/validation";
import { parseFrameName } from "../films/frame-names";
import {
  filesThere,
  listLocalFiles,
  localManifest,
  portable,
  putFiles,
  setAside,
} from "./remote-files";
import { withSentRecord } from "./sent-record";

/** One connection sends at most this much; what arrived is not sent again after a break. */
const SEND_BYTES = 256 * 1024 ** 2;

/** For the form that starts a job: what a command has to do so that CoWork can follow it. */
export const JOB_COMMAND_HINT =
  "Runs in the film's folder on the machine and must stay in the foreground until the work is " +
  "over. If it starts workers with nohup, setsid or &, end it with wait: otherwise the job " +
  "counts as finished at once, and Stop does not reach the workers. Skip frames that are " +
  "already there, so that the same command can fill gaps later.";

const frame = z.number().int().min(0).max(99_999_999);
const jobInputSchema = z
  .object({
    filmId: z.string().min(1).max(100),
    shotId: z.string().min(1).max(100).nullable(),
    machineId: z.string().min(1).max(100),
    name: z.string().trim().min(1, "Give the job a name.").max(STUDIO_LIMITS.name),
    command: z
      .string()
      .max(STUDIO_LIMITS.command)
      .refine((text) => text.trim() !== "", "Enter the command to run.")
      .refine(
        (text) => !text.includes("\0") && Buffer.byteLength(text, "utf8") < MAX_COMMAND_BYTES - 100,
        "The command must be text of ordinary length.",
      ),
    gpus: z.array(z.number().int().min(0).max(63)).max(64),
    hours: z.number().positive().max(STUDIO_LIMITS.jobHours),
    upload: z.array(z.string().max(STUDIO_LIMITS.path)).max(500),
    sendCode: z.boolean(),
    frames: z
      .object({
        remoteDir: z.string().max(STUDIO_LIMITS.path),
        start: frame,
        end: frame,
      })
      .refine((value) => value.end >= value.start, "The last frame comes before the first.")
      .refine((value) => value.end - value.start < 200_000, "That is too many frames for one job.")
      .optional(),
    bringBack: z.boolean(),
  })
  .strict();

export function parseJobInput(raw: unknown): StudioJobInput {
  const input = validateInput(jobInputSchema, raw, "render job");
  return {
    ...input,
    gpus: [...new Set(input.gpus)].sort((a, b) => a - b),
    ...(input.frames
      ? {
          frames: {
            ...input.frames,
            remoteDir: assertRemotePath(input.frames.remoteDir, "The folder of the frames"),
          },
        }
      : {}),
  };
}

/** CUDA counts cards by speed unless told otherwise; the person chose them by nvidia-smi's order. */
export function commandFor(input: Pick<StudioJobInput, "command" | "gpus">): string {
  return input.gpus.length > 0
    ? `export CUDA_DEVICE_ORDER=PCI_BUS_ID\n${input.command}`
    : input.command;
}

function isFrameOf(name: string, frames: NonNullable<StudioJobInput["frames"]>): boolean {
  if (path.posix.dirname(name) !== path.posix.normalize(frames.remoteDir)) return false;
  const frame = parseFrameName(path.posix.basename(name));
  return frame !== null && frame.number >= frames.start && frame.number <= frames.end;
}

/** `src/draw.py` as `src/draw_machine-20261229-191000.py`. */
function asideName(name: string, now: number): string {
  const time = new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const { dir, name: stem, ext } = path.posix.parse(name);
  return path.posix.join(dir, `${stem}_machine-${time}${ext}`);
}

/** Match literal directory changes at command boundaries, not arguments such as `echo cd part`. */
const ENTERED_FOLDER =
  /(?:^|[\r\n;&|(])[ \t]*(?:cd|pushd)[ \t]+(?:--[ \t]+)?(?:"([^"$\\`]+)"|'([^']+)'|((?:\\.|[^\s;&|()'"$\\`])+))(?=[ \t]*(?:[;&|)\r\n]|$))/g;
const unescaped = (text: string) => text.replace(/\\(.)/g, "$1");

/**
 * A file, or a folder the command goes into, that the command spells differently from its path on
 * the machine. The shell does not normalize path names. Do not silently redirect a literal command
 * path to another spelling or edit the person's command.
 */
function otherSpelling(
  command: string,
  namesThere: ReadonlyMap<string, string>,
): { name: string; actual: string } | undefined {
  if (process.platform !== "darwin") return undefined;
  const typed = unescaped(command);
  const usual = portable(typed);
  const folders = Array.from(command.matchAll(ENTERED_FOLDER), ([, double, single, bare]) => {
    const folder = path.posix.normalize(double ?? single ?? unescaped(bare)).replace(/\/$/, "");
    return { folder, prefix: portable(folder) + "/" };
  });
  for (const [name, actual] of namesThere) {
    const isSpelledAlike = name === actual && usual === typed;
    if (isSpelledAlike) continue;
    if (usual.includes(name) && !typed.includes(actual)) return { name, actual };
    for (const { folder, prefix } of folders) {
      if (!name.startsWith(prefix) || actual.startsWith(folder + "/")) continue;
      const target = actual.split("/").slice(0, folder.split("/").length).join("/");
      return { name: portable(folder), actual: target };
    }
  }
  return undefined;
}

/**
 * Sends the film's code and the files a job names to the same places in the film's folder on the
 * machine, but only those that are not there with the same contents. A file somebody changed
 * there since CoWork last sent it is kept beside the new one, under another name. Returns what
 * was left out.
 */
export async function sendJobFiles(
  run: RemoteRunner,
  machine: GpuMachine,
  input: {
    filmId: string;
    root: string;
    command: string;
    paths: string[];
    /** Files from `collectFilmCode`, which has already left out what must stay here. */
    code: readonly string[];
    /** Set when a job runs again: what it finished there of these is never replaced. */
    drawn?: StudioJobInput["frames"];
    /** Files it refuses stay here, like those that may hold keys. */
    mayRead?: (absolutePath: string) => boolean;
    signal: AbortSignal;
    onStep: (text: string) => void;
    /** Where it is remembered what was sent. */
    dataDir: string;
    now: number;
  },
): Promise<{ skipped: string[]; keptThere: string[] }> {
  if (input.paths.length === 0 && input.code.length === 0) return { skipped: [], keptThere: [] };
  const { root, signal, mayRead } = input;
  const folder = workFolderFor(input.filmId);
  const listed = await listLocalFiles(root, input.paths, signal);
  const isKept = (name: string) => mayRead !== undefined && !mayRead(path.join(root, name));
  const named = listed.files.filter((name) => !isKept(name));
  const kept = listed.files.filter(isKept);
  const skipped = [...listed.skipped, ...kept];
  const given = input.paths.map((entry) => entry.replace(/\/+$/, "").normalize("NFC"));
  const refused = skipped.find((name) => given.includes(name.normalize("NFC")));
  if (refused) {
    throw new Error(
      kept.includes(refused)
        ? `The agent's session may not read ${refused}, so it is not sent.`
        : `${refused} is a link or may hold keys, so it is not sent.`,
    );
  }
  if (input.paths.length > 0 && named.length === 0) {
    throw new Error("There is nothing to send in the chosen files.");
  }
  const files = [...new Set([...input.code, ...named].map(portable))];
  const place = { folder, relativeTo: "base" as const };
  const where = { filmId: input.filmId, machineId: machine.id, ...place };
  return withSentRecord(input.dataDir, where, async (record) => {
    input.onStep("Comparing files with the machine.");
    const [here, { there, unread: unreadThere, namesThere, ambiguous }] = await Promise.all([
      localManifest(root, { names: files, signal }),
      filesThere(run, machine, { ...place, names: files, signal }),
    ]);
    const nameThere = (name: string) => namesThere.get(name) ?? name;
    const unread = files.find((name) => !here.has(name));
    if (unread) throw new Error(`${unread} could not be read, or it changed just now.`);
    const uncertain = files.find((name) => unreadThere.has(nameThere(name)));
    if (uncertain) {
      if (ambiguous.has(uncertain))
        throw new Error(
          `${uncertain} has multiple spellings on the machine. Check both paths before sending.`,
        );
      throw new Error(
        `${uncertain} could not be read on the machine or changed just now. Try again.`,
      );
    }
    const other = otherSpelling(input.command, namesThere);
    if (other) {
      throw new Error(
        `The spelling of ${other.name} in the command differs from its path on the machine. Copy this path into the command: ${other.actual}`,
      );
    }
    const changed: string[] = [];
    const aside = new Map<string, string>();
    for (const name of files) {
      const mine = here.get(name)?.sha256 ?? "";
      const theirs = nameThere(name);
      const other = there.get(theirs)?.sha256;
      if (other === mine) {
        record[name] = mine;
        continue;
      }
      if (there.get(theirs)?.bytes && input.drawn && isFrameOf(name, input.drawn)) continue;
      changed.push(name);
      // Work done there, or a file nobody knows the origin of.
      if (other && other !== record[name]) aside.set(theirs, asideName(theirs, input.now));
    }
    await setAside(run, machine, { ...place, names: aside, signal });
    const groups: string[][] = [];
    let bytes = 0;
    for (const name of changed) {
      const size = here.get(name)?.bytes ?? 0;
      if (groups.length === 0 || bytes + size > SEND_BYTES) {
        groups.push([]);
        bytes = 0;
      }
      groups[groups.length - 1].push(name);
      bytes += size;
    }
    let sent = 0;
    for (const paths of groups) {
      input.onStep(`Sending files: ${sent} of ${changed.length}.`);
      await putFiles(run, machine, { root, paths, before: there, namesThere, ...place, signal });
      for (const name of paths) record[name] = here.get(name)?.sha256 ?? "";
      sent += paths.length;
    }
    return { skipped, keptThere: [...aside.values()] };
  });
}
