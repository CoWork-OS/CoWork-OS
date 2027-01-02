/**
 * What the window can ask of the Studio: one channel, one strict schema per method, and only from
 * the owner in the app's own window. The window names things by id. It never supplies a price, an
 * address, a path outside a film's folder or proof that the person clicked: prices are read again
 * by the main process, folders outside a film come from the system's own dialogs, and only this
 * file makes the permits that start an agent on the person's sign-in.
 */
import {
  BrowserWindow,
  shell,
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type WebContents,
} from "electron";
import * as os from "node:os";
import * as path from "node:path";
import { z } from "zod";
import {
  isShotCode,
  isStudioItemCode,
  STUDIO_WORK_KINDS,
  STUDIO_ITEM_STATUSES,
  STUDIO_OUTPUT_STATES,
  STUDIO_CLOUDS,
  STUDIO_IPC_CHANNELS,
  STUDIO_LIMITS,
  STUDIO_SERVER_PROGRAMS,
  STUDIO_SHOT_STATUSES,
  type StudioMethodName,
  type StudioMethods,
} from "../../shared/studio";
import { CLAUDE_CODE_EFFORTS, CLAUDE_CODE_MODELS, LLM_PROVIDER_TYPES } from "../../shared/types";
import { PersonPermit } from "../studio/contracts";
import type { StudioService, StudioWindowRequest } from "../studio/studio-service";
import { createLogger } from "../utils/logger";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import {
  AgentRoleAccessProfileIdSchema,
  ConnectedAgentChoicesSchema,
  validateInput,
  WorkspaceIdSchema,
} from "../utils/validation";
import { isMainWindowSender } from "./claude-code-handlers";

const logger = createLogger("StudioHandlers");

const CONTROL = /[\p{Cc}]/u;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Unknown id");
/** One line, such as a name. */
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((text) => !CONTROL.test(text), "Use one line of text");
const someLine = (max: number) => line(max).refine((text) => text.length > 0, "Can't be empty");
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !value.includes("\0"), "Contains characters that can't be used");

/** A path below a folder the main process knows. The parts check it again on the disk. */
const isBelow = (path: string): boolean =>
  !CONTROL.test(path) && !/^(?:[\\/]|[A-Za-z]:)/.test(path) && !path.split(/[\\/]/).includes("..");
const relativeFolder = z
  .string()
  .max(STUDIO_LIMITS.path)
  .refine(isBelow, "Choose a place inside the folder");
const relativePath = relativeFolder.refine((path) => path.trim().length > 0, "Name a file");
const pullFields = {
  paths: z.array(relativePath).min(1).max(2_000),
  replace: z.boolean(),
  reviewId: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
};
const hasPullReview = ({ replace, reviewId }: { replace: boolean; reviewId?: string }) =>
  replace === (reviewId !== undefined);
/** A place on one of the person's servers. It is quoted and checked where it is used. */
const serverFolder = line(STUDIO_LIMITS.path);

const frame = z.number().int().min(0).max(99_999_999);
const width = z.number().int().min(16).max(2_560);
const inFilm = { filmId: id };
/** Base64 has four characters for three bytes. */
const pictureData = z
  .string()
  .min(1)
  .max(Math.ceil(STUDIO_LIMITS.pictureBytes / 3) * 4);
const nothing = z.object({}).strict();
const seatIds = z.array(id).max(STUDIO_LIMITS.seatsPerFilm);
const cloud = z.enum(STUDIO_CLOUDS);

const runtime = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("provider"),
      providerType: z.enum(LLM_PROVIDER_TYPES),
      modelKey: someLine(200),
    })
    .strict(),
  z
    .object({
      kind: z.literal("claude_code"),
      model: z.enum(CLAUDE_CODE_MODELS).optional(),
      effort: z.enum(CLAUDE_CODE_EFFORTS).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("agent"),
      agentId: z.string().uuid(),
      options: ConnectedAgentChoicesSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("server"),
      accountId: id,
      model: someLine(200).optional(),
      access: z.enum(["edit", "full"]),
      folder: serverFolder.optional(),
    })
    .strict(),
]);

const shotFields = z.object({
  code: z.string().refine(isShotCode, "Use letters, digits, - and _ for a shot's code"),
  title: line(200),
  notes: text(STUDIO_LIMITS.notes),
  frameStart: frame,
  frameEnd: frame,
  framesDir: relativeFolder,
  status: z.enum(STUDIO_SHOT_STATUSES),
  ownerSeatId: id.nullable(),
});
const shot = shotFields
  .extend({ id: id.optional(), ...inFilm })
  .strict()
  .refine((value) => value.frameEnd >= value.frameStart, {
    message: "The last frame comes before the first",
    path: ["frameEnd"],
  });
/** Only what is different; the main process checks the shot as a whole that comes out of it. */
const shotChange = shotFields
  .partial()
  .extend({ id, ...inFilm })
  .strict();

const noteFields = z.object({
  cutId: id,
  frame,
  body: text(STUDIO_LIMITS.notes).refine((body) => body.trim().length > 0, "Write a note"),
  done: z.boolean(),
});

const project = { projectId: id };
const projectFields = {
  id: id.optional(),
  expectedUpdatedAt: z.number().int().nonnegative().optional(),
  workspaceId: WorkspaceIdSchema,
  name: someLine(STUDIO_LIMITS.name),
  brief: text(STUDIO_LIMITS.brief),
  folder: relativeFolder,
};
const video = {
  fps: z.number().min(1).max(240),
  width: z.number().int().min(16).max(16_384),
  height: z.number().int().min(16).max(16_384),
};
const revision = z.number().int().positive();
const handoverRef = z.object({ id, revision }).strict();
const itemFields = {
  ...project,
  code: z.string().refine(isStudioItemCode, "Use a short lowercase code"),
  title: someLine(200),
  notes: text(STUDIO_LIMITS.notes),
  status: z.enum(STUDIO_ITEM_STATUSES),
  ownerSeatId: id.nullable(),
};

type Schemas = { [K in StudioMethodName]: z.ZodType<StudioMethods[K]["input"]> };

export const STUDIO_REQUEST_SCHEMAS: Schemas = {
  "projects.list": z.object({ archived: z.boolean() }).strict(),
  "projects.get": z.object(project).strict(),
  "projects.save": z.discriminatedUnion("kind", [
    z.object({ ...projectFields, kind: z.enum(STUDIO_WORK_KINDS) }).strict(),
    z.object({ ...projectFields, kind: z.literal("film"), ...video }).strict(),
  ]),
  "projects.start": z
    .object({
      kind: z.enum([...STUDIO_WORK_KINDS, "film"]),
      name: someLine(STUDIO_LIMITS.name),
      brief: text(STUDIO_LIMITS.brief).refine((brief) => brief.trim().length > 0, "Can't be empty"),
      place: z
        .object({ workspaceId: WorkspaceIdSchema, folder: relativeFolder })
        .strict()
        .optional(),
    })
    .strict(),
  "items.save": z.union([
    z.object(itemFields).strict(),
    z.object({ ...itemFields, id, revision }).strict(),
  ]),
  "items.remove": z.object({ ...project, id, revision }).strict(),
  "outputs.pick": z.object(project).strict(),
  "outputs.add": z
    .object({ ...project, itemId: id.nullable(), path: relativePath, label: line(200) })
    .strict(),
  "outputs.review": z
    .object({
      ...project,
      id,
      revision,
      state: z.enum(STUDIO_OUTPUT_STATES),
      feedback: text(STUDIO_LIMITS.notes),
    })
    .strict(),
  "outputs.preview": z.object({ ...project, id }).strict(),
  "outputs.reveal": z.object({ ...project, id }).strict(),
  "jobs.remoteFiles": z.object({ ...project, jobId: id }).strict(),
  "jobs.pullFiles": z
    .object({ ...project, jobId: id, ...pullFields })
    .strict()
    .refine(hasPullReview, "Review the conflicting files before replacing them."),
  "films.list": z.object({ archived: z.boolean() }).strict(),
  "films.get": z.object(inFilm).strict(),
  "films.save": z.object({ ...projectFields, ...video }).strict(),
  "films.archive": z.object({ ...inFilm, archived: z.boolean() }).strict(),
  "films.pickFolder": nothing,
  "films.pause": z.object({ ...inFilm, paused: z.boolean() }).strict(),
  "films.planStarts": z.object({ ...inFilm, on: z.boolean() }).strict(),
  "films.crewMachines": z.object({ ...inFilm, machineIds: z.array(id).max(50) }).strict(),
  "films.watch": z.object({ filmId: id.nullable(), machines: z.boolean() }).strict(),

  "shots.detect": z.object(inFilm).strict(),
  "shots.save": z.union([shot, shotChange]),
  "shots.saveMany": z
    .object({ ...inFilm, shots: z.array(shot).min(1).max(STUDIO_LIMITS.shotsPerFilm) })
    .strict()
    .refine((input) => input.shots.every((entry) => entry.filmId === input.filmId), {
      message: "All shots must belong to the film",
      path: ["shots"],
    }),
  "shots.remove": z.object({ ...inFilm, shotId: id }).strict(),
  "shots.reorder": z
    .object({ ...inFilm, shotIds: z.array(id).max(STUDIO_LIMITS.shotsPerFilm) })
    .strict(),
  "shots.frame": z.object({ ...inFilm, shotId: id, frame, width }).strict(),

  "seats.add": z
    .object({
      ...inFilm,
      handle: z.string().max(STUDIO_LIMITS.handle),
      role: text(STUDIO_LIMITS.role),
      runtime,
      expectedServerSignIn: someLine(STUDIO_LIMITS.path * 2 + 256).optional(),
      accessProfileId: AgentRoleAccessProfileIdSchema.optional(),
      firstMessage: text(STUDIO_LIMITS.message),
    })
    .strict()
    .refine(
      ({ runtime, expectedServerSignIn }) =>
        (runtime.kind === "server") === (expectedServerSignIn !== undefined),
      "Choose the server sign-in again.",
    ),
  "seats.update": z
    .object({
      ...inFilm,
      seatId: id,
      handle: z.string().max(STUDIO_LIMITS.handle),
      role: text(STUDIO_LIMITS.role),
    })
    .strict(),
  "seats.remove": z.object({ ...inFilm, seatId: id }).strict(),
  "seats.stop": z.object({ ...inFilm, seatId: id }).strict(),
  "seats.startOver": z.object({ ...inFilm, seatId: id }).strict(),
  "seats.deliver": z.object({ ...inFilm, seatIds: seatIds.min(1) }).strict(),
  "seats.turns": z.object({ ...inFilm, seatId: id }).strict(),
  "seats.updates": z.object(inFilm).strict(),
  "seats.picture": z.object({ ...inFilm, seatId: id, pictureId: id, width }).strict(),
  "seats.sound": z.object({ ...inFilm, seatId: id, soundId: id }).strict(),
  "seats.ofSession": z.object({ taskId: id }).strict(),
  "seats.pushFiles": z
    .object({ ...inFilm, seatId: id, paths: z.array(relativePath).max(500) })
    .strict(),
  "seats.remoteFiles": z.object({ ...inFilm, seatId: id }).strict(),
  "seats.pullFiles": z
    .object({ ...inFilm, seatId: id, ...pullFields })
    .strict()
    .refine(hasPullReview, "Review the conflicting files before replacing them."),

  "messages.send": z
    .object({
      ...inFilm,
      body: text(STUDIO_LIMITS.message),
      toSeatIds: seatIds,
      toEveryone: z.boolean(),
      pictures: z
        .array(z.object({ data: pictureData }).strict())
        .min(1)
        .max(STUDIO_LIMITS.messagePictures)
        .optional(),
      shotId: id.optional(),
      replyToId: id.optional(),
      handover: z
        .object({
          handle: z.string().min(1).max(STUDIO_LIMITS.handle),
          runtimeLabel: text(1000),
          item: handoverRef.optional(),
          output: handoverRef.optional(),
        })
        .strict()
        .optional(),
    })
    .strict()
    .refine(({ body, pictures }) => body.trim().length > 0 || pictures, "Write a message"),
  "messages.picture": z.object({ ...inFilm, messageId: id, name: someLine(80), width }).strict(),
  "messages.older": z.object({ ...inFilm, beforeSeq: z.number().int().min(0).safe() }).strict(),
  "claims.release": z.object({ ...inFilm, claimId: id }).strict(),

  "cuts.add": z.object({ ...inFilm, shotId: id.nullable() }).strict(),
  "cuts.detect": z.object(inFilm).strict(),
  "cuts.picture": z.object({ ...inFilm, cutId: id, width }).strict(),
  "cuts.addPaths": z
    .object({ ...inFilm, paths: z.array(relativePath).min(1).max(60), shotId: id.nullable() })
    .strict(),
  "cuts.state": z
    .object({
      ...inFilm,
      cutId: id,
      state: z.enum(["new", "changes", "approved"]),
      createdAt: z.number().int().min(0),
      fileVersion: z.string().min(1).max(60).optional(),
      decision: z.string().min(1).max(80).optional(),
    })
    .strict(),
  "cuts.remove": z.object({ ...inFilm, cutId: id }).strict(),
  "notes.save": z.union([
    noteFields.extend(inFilm).strict(),
    noteFields
      .partial()
      .extend({ id, ...inFilm })
      .strict(),
  ]),
  "notes.remove": z.object({ ...inFilm, noteId: id }).strict(),
  "notes.send": z.object({ ...inFilm, cutId: id, toSeatIds: seatIds.min(1) }).strict(),

  "machines.get": nothing,
  "machines.check": z.object({ machineId: id }).strict(),
  "machines.trust": z.object({ machineId: id, fingerprint: someLine(200) }).strict(),
  "machines.dismissAlert": z.object({ alertId: someLine(200) }).strict(),
  "machines.inClouds": z.object({ machineId: id }).strict(),
  "machines.follow": z.object({ machineId: id, cloud, instanceId: someLine(200) }).strict(),
  "machines.monthLimit": z.object({ usd: z.number().min(0).max(1_000_000).nullable() }).strict(),

  "jobs.start": z
    .object({
      ...inFilm,
      shotId: id.nullable(),
      machineId: id,
      name: someLine(STUDIO_LIMITS.name),
      command: text(STUDIO_LIMITS.command).refine(
        (command) => command.trim().length > 0,
        "Write a command",
      ),
      gpus: z.array(z.number().int().min(0).max(63)).max(64),
      hours: z.number().positive().max(STUDIO_LIMITS.jobHours),
      upload: z.array(relativePath).max(200),
      sendCode: z.boolean(),
      frames: z
        .object({ remoteDir: relativeFolder, start: frame, end: frame })
        .strict()
        .refine((frames) => frames.end >= frames.start, "The last frame comes before the first")
        .optional(),
      bringBack: z.boolean(),
    })
    .strict(),
  "jobs.preview": z.object(inFilm).strict(),
  "jobs.stop": z.object({ ...inFilm, jobId: id }).strict(),
  "jobs.log": z.object({ ...inFilm, jobId: id }).strict(),
  "jobs.frame": z.object({ ...inFilm, jobId: id, width }).strict(),
  "jobs.sync": z.object({ ...inFilm, jobId: id, replace: z.boolean() }).strict(),
  "jobs.again": z.object({ ...inFilm, jobId: id }).strict(),

  "clouds.saveKey": z.object({ cloud, key: someLine(2_000) }).strict(),
  "clouds.removeKey": z.object({ cloud }).strict(),
  "clouds.offers": nothing,
  "clouds.sshKeys": nothing,
  "clouds.setSshKey": z
    .object({
      cloud,
      // Never a path: a file comes from one of the person's machines or from the system's dialog.
      from: z.union([z.enum(["own", "file"]), z.object({ machineId: id }).strict()]),
    })
    .strict(),
  "rentals.ofTask": z.object({ taskId: id }).strict(),
  "rentals.rent": z
    .object({
      offerId: someLine(600),
      name: someLine(STUDIO_LIMITS.name),
      hours: z
        .number()
        .positive()
        .max(24 * 31),
      capUsd: z.number().positive().max(100_000),
      endWhenDone: z.boolean(),
      endOnTime: z.boolean().optional(),
      // What the person saw. The main process reads the real price and refuses a higher one.
      shownHourlyUsd: z.number().positive().max(10_000),
      filmId: id.optional(),
    })
    .strict(),
  "rentals.reviewEnd": z.object({ rentalId: id }).strict(),
  "rentals.end": z
    .object({
      rentalId: id,
      confirmation: z.union([
        z.object({ reviewId: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
        z.object({ withoutReview: z.literal(true) }).strict(),
      ]),
    })
    .strict(),
  "rentals.update": z
    .object({
      rentalId: id,
      hours: z
        .number()
        .positive()
        .max(24 * 31)
        .optional(),
      capUsd: z.number().positive().max(100_000).optional(),
      endWhenDone: z.boolean().optional(),
      endOnTime: z.boolean().optional(),
    })
    .strict(),
  "rentals.forget": z.object({ rentalId: id }).strict(),

  "accounts.save": z
    .object({
      id: id.optional(),
      machineId: id,
      program: z.enum(STUDIO_SERVER_PROGRAMS),
      label: someLine(STUDIO_LIMITS.name),
      configDir: serverFolder,
    })
    .strict(),
  "accounts.remove": z.object({ accountId: id }).strict(),
  "accounts.check": z.object({ accountId: id }).strict(),
  "accounts.signIn": z.object({ accountId: id }).strict(),
};

type RateLimit = { maxRequests: number; windowMs: number };
const perMinute = (maxRequests: number): RateLimit => ({ maxRequests, windowMs: 60_000 });

/** Everything else that changes something; reading a page is `frequent`. */
const RATE_LIMITS: Partial<Record<StudioMethodName, RateLimit>> = {
  "films.list": RATE_LIMIT_CONFIGS.frequent,
  "projects.list": RATE_LIMIT_CONFIGS.frequent,
  "projects.get": RATE_LIMIT_CONFIGS.frequent,
  "jobs.remoteFiles": RATE_LIMIT_CONFIGS.expensive,
  "jobs.pullFiles": RATE_LIMIT_CONFIGS.expensive,
  "outputs.reveal": RATE_LIMIT_CONFIGS.expensive,
  // The list of files asks once for each sound that comes on screen.
  "outputs.preview": RATE_LIMIT_CONFIGS.frequent,
  "films.get": RATE_LIMIT_CONFIGS.frequent,
  "films.watch": RATE_LIMIT_CONFIGS.frequent,
  // Holding an arrow key steps through the frames of a shot.
  "shots.frame": perMinute(900),
  "shots.save": RATE_LIMIT_CONFIGS.frequent,
  "seats.turns": RATE_LIMIT_CONFIGS.frequent,
  "seats.updates": RATE_LIMIT_CONFIGS.frequent,
  "seats.picture": perMinute(900),
  "seats.sound": RATE_LIMIT_CONFIGS.frequent,
  "messages.picture": perMinute(900),
  "cuts.picture": perMinute(900),
  // Every session that is opened asks once.
  "seats.ofSession": RATE_LIMIT_CONFIGS.frequent,
  "messages.older": RATE_LIMIT_CONFIGS.frequent,
  "notes.save": RATE_LIMIT_CONFIGS.frequent,
  "machines.get": RATE_LIMIT_CONFIGS.frequent,
  "jobs.log": RATE_LIMIT_CONFIGS.frequent,
  "jobs.frame": RATE_LIMIT_CONFIGS.frequent,
  // These walk a folder, copy files or start a turn.
  "shots.detect": perMinute(20),
  "cuts.detect": perMinute(20),
  "projects.start": perMinute(20),
  "seats.add": perMinute(20),
  "seats.deliver": perMinute(30),
  "messages.send": perMinute(30),
  "notes.send": perMinute(30),
  "seats.pushFiles": RATE_LIMIT_CONFIGS.expensive,
  "seats.pullFiles": RATE_LIMIT_CONFIGS.expensive,
  "seats.remoteFiles": perMinute(20),
  "jobs.preview": perMinute(20),
  "jobs.start": RATE_LIMIT_CONFIGS.expensive,
  "jobs.again": RATE_LIMIT_CONFIGS.expensive,
  "jobs.sync": RATE_LIMIT_CONFIGS.expensive,
  "clouds.offers": perMinute(20),
  "machines.inClouds": perMinute(20),
  // Money and keys.
  "clouds.saveKey": RATE_LIMIT_CONFIGS.limited,
  "clouds.removeKey": RATE_LIMIT_CONFIGS.limited,
  "clouds.setSshKey": RATE_LIMIT_CONFIGS.limited,
  "rentals.ofTask": RATE_LIMIT_CONFIGS.frequent,
  "machines.follow": RATE_LIMIT_CONFIGS.limited,
  "machines.monthLimit": RATE_LIMIT_CONFIGS.limited,
  "rentals.rent": RATE_LIMIT_CONFIGS.limited,
  "rentals.end": RATE_LIMIT_CONFIGS.limited,
  "rentals.update": RATE_LIMIT_CONFIGS.limited,
  "rentals.forget": RATE_LIMIT_CONFIGS.limited,
};

export interface StudioIpcDeps {
  getMainWindow: () => BrowserWindow | null;
  /** The person this computer belongs to, not someone who joined one of their sessions. */
  isOwner: (event: IpcMainInvokeEvent) => boolean;
  service: () => Pick<StudioService, "request" | "unwatch"> | null;
  /** Asks for files or folders; empty when the person cancelled. */
  openDialog?: (event: IpcMainInvokeEvent, options: OpenDialogOptions) => Promise<string[]>;
}

async function openSystemDialog(
  event: IpcMainInvokeEvent,
  options: OpenDialogOptions,
): Promise<string[]> {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const result =
    owner && !owner.isDestroyed()
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

const isMethod = (method: unknown): method is StudioMethodName =>
  typeof method === "string" && Object.hasOwn(STUDIO_REQUEST_SCHEMAS, method);

export function setupStudioHandlers(deps: StudioIpcDeps): void {
  const openDialog = deps.openDialog ?? openSystemDialog;
  const limitKey = (method: StudioMethodName) => `${STUDIO_IPC_CHANNELS.REQUEST}:${method}`;
  for (const method of Object.keys(STUDIO_REQUEST_SCHEMAS) as StudioMethodName[]) {
    rateLimiter.configure(limitKey(method), RATE_LIMITS[method] ?? RATE_LIMIT_CONFIGS.standard);
  }

  /**
   * A page that is closed or loaded again can't say that nobody looks anymore, and the machines
   * would be asked as often as while somebody does.
   */
  const watching = new WeakSet<WebContents>();
  const endWatchWith = (sender: WebContents) => {
    if (watching.has(sender)) return;
    watching.add(sender);
    const stop = () => {
      // Not through the window's request path: nothing of the window is left to ask with.
      deps
        .service()
        ?.unwatch()
        .catch((error: unknown) => logger.debug("Watching did not end:", error));
    };
    sender.on("destroyed", stop);
    sender.on("render-process-gone", stop);
    sender.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) stop();
    });
  };

  const answer = async <K extends StudioMethodName>(
    method: K,
    raw: unknown,
    event: IpcMainInvokeEvent,
  ): Promise<StudioMethods[K]["output"]> => {
    if (!rateLimiter.check(limitKey(method))) {
      throw new Error("That was a lot of requests at once. Try again in a minute.");
    }
    const schema: z.ZodType<StudioMethods[K]["input"]> = STUDIO_REQUEST_SCHEMAS[method];
    const input = validateInput(schema, raw, "Studio request");
    const service = deps.service();
    if (!service) throw new Error("The Studio couldn't start. Restart CoWork OS to try again.");
    const request: StudioWindowRequest = {
      permit: (seatId) => new PersonPermit(seatId),
      pickOutput: async (startIn) =>
        (
          await openDialog(event, {
            title: "Choose a project file",
            defaultPath: startIn,
            properties: ["openFile"],
          })
        ).at(0) ?? null,
      reveal: (file) => shell.showItemInFolder(file),
      pickFolder: async () =>
        (
          await openDialog(event, {
            title: "Choose a project folder",
            properties: ["openDirectory", "createDirectory"],
          })
        ).at(0) ?? null,
      pickKeyFile: async () =>
        (
          await openDialog(event, {
            title: "Choose a private SSH key",
            defaultPath: path.join(os.homedir(), ".ssh"),
            // Key files are often in a hidden folder and have no extension.
            properties: ["openFile", "showHiddenFiles"],
          })
        ).at(0) ?? null,
      pickMedia: (startIn) =>
        openDialog(event, {
          title: "Add videos or pictures to review",
          defaultPath: startIn,
          properties: ["openFile", "multiSelections"],
          filters: [
            {
              name: "Videos and pictures",
              extensions: ["mp4", "mov", "webm", "mkv", "png", "jpg", "jpeg", "webp"],
            },
          ],
        }),
    };
    if (method === "films.watch") endWatchWith(event.sender);
    return service.request(method, input, request);
  };

  ipcMain.handle(
    STUDIO_IPC_CHANNELS.REQUEST,
    async (event, method: unknown, raw: unknown): Promise<unknown> => {
      if (!isMainWindowSender(event, deps.getMainWindow()) || !deps.isOwner(event)) {
        throw new Error("The Studio is only available in this app's own window.");
      }
      if (!isMethod(method)) throw new Error("The Studio doesn't know this request.");
      try {
        return await answer(method, raw, event);
      } catch (error) {
        // The message goes to the window; a request can hold a key, so its input is never logged.
        logger.debug(`${method} was refused or failed`);
        throw error;
      }
    },
  );
}
