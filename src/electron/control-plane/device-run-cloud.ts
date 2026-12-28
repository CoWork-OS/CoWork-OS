import { createHash } from "node:crypto";
import { z } from "zod";
import {
  chunkHashes,
  fileRevision,
  folderRevision,
  fileChunk,
  RUN_CHUNK_BYTES,
  RUN_TREE_LIMIT,
  type FileRevision,
  type FolderRevision,
  type RunProgress,
  DEVICE_RUN as rpc,
} from "../../shared/device-run";
import { RoomStore, type RunVault } from "./room-store";
import { configuredBucket, type RoomBucket } from "./room-bucket";
import { contentHash } from "./device-run-files";
import { checkFolder } from "./device-run-folders";
import { decodePart } from "./device-run-chunks";

type Revision = FileRevision | FolderRevision;
type Progress = NonNullable<RunProgress["cloud"]>;
const manifest = z
  .object({
    revision: z.union([fileRevision, folderRevision]),
    parts: z.array(chunkHashes).max(RUN_TREE_LIMIT),
  })
  .strict();
// 16 GiB at 512 KiB per hash, plus partial chunks and UTF-8 paths.
const manifestLimit = 5 * 1024 ** 2;
const chunkLimit = RUN_CHUNK_BYTES + 28;
export const revisionKey = (file: Revision) => contentHash(file.name + "/" + file.hash);
function files(revision: Revision): FileRevision[] {
  return "entries" in revision
    ? revision.entries.map(({ parent, ...entry }) => ({
        ...entry,
        tree: { parent, hash: revision.hash },
      }))
    : [revision];
}

class MissingPlan extends Error {}

export class DeviceRunCloud {
  private cached?: RoomBucket;
  constructor(
    private readonly destination: () => RoomBucket | undefined = configuredBucket,
    private readonly vault = new RoomStore(),
  ) {}
  label() {
    return this.destination()?.label;
  }
  connect(
    progress: Progress,
    runId: string,
    taskId: string,
    check: () => void,
    request: (method: string, params: object) => Promise<unknown>,
    vault?: RunVault,
  ) {
    const bucket = this.destination();
    if (!bucket || bucket.label !== progress.label) throw new Error("Run bucket changed.");
    if (bucket.label !== this.cached?.label) this.cached = bucket;
    return new Archive(
      this.cached,
      vault ?? this.vault,
      progress,
      runId + ":" + taskId,
      check,
      request,
    );
  }
}

// Only the coordinator has the cloud credentials and profile key. Peers use
// their existing workspace-scoped file RPCs, including on an offline replay.
export type CloudRevision = Awaited<ReturnType<Archive["openRevision"]>>;
class Archive {
  constructor(
    private bucket: RoomBucket,
    private vault: Pick<RunVault, "runObjectId" | "sealRunObject" | "openRunObject">,
    private progress: Progress,
    private scope: string,
    private check: () => void,
    private request: (method: string, params: object) => Promise<unknown>,
  ) {}

  private async plan(key: string, source?: Revision, previous?: z.infer<typeof manifest>) {
    this.check();
    const id = this.vault.runObjectId(this.scope + ":plan:" + key);
    const sealed = await this.bucket.ensure(
      id,
      async () => {
        if (!source || revisionKey(source) !== key) throw new MissingPlan("Missing file index.");
        const prior = new Map(
          previous && files(previous.revision).map((file, i) => [file.hash, previous.parts[i]]),
        );
        const parts: string[][] = [];
        for (const file of files(source)) {
          this.check();
          const hashes =
            prior.get(file.hash) ??
            chunkHashes.parse(await this.request(rpc.describeFile, { file }));
          if (hashes.length !== Math.ceil(file.size / RUN_CHUNK_BYTES))
            throw new Error("Invalid chunk index.");
          parts.push(hashes);
        }
        this.check();
        return this.vault.sealRunObject(
          id,
          Buffer.from(JSON.stringify({ revision: source, parts })),
        );
      },
      manifestLimit,
    );
    const result = manifest.parse(
      JSON.parse(this.vault.openRunObject(id, sealed).toString("utf8")),
    );
    const { revision, parts } = result;
    if ("entries" in revision) checkFolder(revision);
    else if (revision.tree) throw new Error("Invalid top-level file.");
    const entries = files(revision);
    if (
      revisionKey(revision) !== key ||
      parts.length !== entries.length ||
      entries.some((file, i) => parts[i].length !== Math.ceil(file.size / RUN_CHUNK_BYTES))
    )
      throw new Error("Invalid bucket manifest.");
    return result;
  }

  private async chunk(file: FileRevision, offset: number, hash: string, canRepair: boolean) {
    this.check();
    const id = this.vault.runObjectId(this.scope + ":chunk:" + hash);
    let uploaded = false;
    const sealed = await this.bucket.ensure(
      id,
      async () => {
        this.check();
        if (!canRepair) throw new Error("Waiting for the source.");
        const chunk = fileChunk.parse(await this.request(rpc.readChunk, { file, offset }));
        const data = decodePart(file, chunk);
        if (chunk.offset !== offset || chunk.hash !== hash) throw new Error("Source changed.");
        this.check();
        uploaded = true;
        return this.vault.sealRunObject(id, data);
      },
      chunkLimit,
    );
    const bytes = this.vault.openRunObject(id, sealed);
    if (
      bytes.length !== Math.min(file.size - offset, RUN_CHUNK_BYTES) ||
      createHash("sha256").update(bytes).digest("hex") !== hash
    )
      throw new Error("Invalid stored chunk.");
    if (uploaded) this.progress.uploaded += bytes.length;
    return { bytes, uploaded };
  }

  // The immutable encrypted plan is written first. Only the local durable
  // cursor can mark it ready to deliver, after all its chunks were verified.
  async openRevision(
    key: string,
    source: Revision | undefined,
    previousKey: string | undefined,
    canRepair: boolean,
  ) {
    // A provider lifecycle rule may have expired the old manifest. Continue
    // with conditional per-chunk reads when that optimization is unavailable.
    let previous;
    if (previousKey) {
      try {
        previous = await this.plan(previousKey);
      } catch (error) {
        if (!(error instanceof MissingPlan)) throw error;
      }
    }
    const plan = await this.plan(key, source, previous);
    const verified = new Set(previous?.parts.flat());
    // Repeated blocks (for example sparse datasets) only need one bucket
    // read while streaming. Keep at most four decrypted blocks per relay.
    const recent = new Map<string, Buffer>();
    return {
      revision: plan.revision,
      upload: async (
        cursor: { through: number },
        checkpoint: () => void,
        report: (p: NonNullable<RunProgress["transfer"]>) => void,
      ) => {
        let n = 0;
        const entries = files(plan.revision);
        for (const [i, file] of entries.entries()) {
          for (const [j, hash] of plan.parts[i].entries()) {
            const offset = j * RUN_CHUNK_BYTES;
            this.check();
            if (++n > cursor.through) {
              report({ bytes: offset, total: file.size, index: i + 1, count: entries.length });
              const reused =
                verified.has(hash) || !(await this.chunk(file, offset, hash, !!source)).uploaded;
              if (reused) this.progress.reused += Math.min(RUN_CHUNK_BYTES, file.size - offset);
              cursor.through = n;
              if (n % 32 === 0) checkpoint();
            }
            verified.add(hash);
          }
        }
      },
      reader: (i: number) => ({
        parts: plan.parts[i],
        read: async (file: FileRevision, offset: number) => {
          const hash = plan.parts[i][offset / RUN_CHUNK_BYTES];
          let bytes = recent.get(hash);
          if (!bytes) {
            bytes = (await this.chunk(file, offset, hash, canRepair)).bytes;
            this.progress.downloaded += bytes.length;
            recent.set(hash, bytes);
            if (recent.size > 4) recent.delete(recent.keys().next().value!);
          }
          return { offset, hash, data: bytes.toString("base64") };
        },
      }),
    };
  }
}
