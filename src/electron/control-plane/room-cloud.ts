import { configuredBucket, type RoomBucket } from "./room-bucket";
import type { RoomLog } from "./room-log";

export class RoomCloud {
  private busy = new WeakSet<RoomLog>();
  private retry = new WeakMap<RoomLog, number>();
  constructor(readonly bucket?: RoomBucket) {}
  static configured() {
    try {
      return new RoomCloud(configuredBucket());
    } catch {
      return new RoomCloud();
    }
  }
  status(room: RoomLog) {
    const { bucket } = this;
    if (!bucket) return;
    const state = room.record.cloud?.label === bucket.label ? room.record.cloud : undefined;
    return {
      label: bucket.label,
      busy: this.busy.has(room),
      failed: this.retry.has(room),
      enabled: !!state?.enabled,
      count: state?.count ?? 0,
      time: state?.time,
    };
  }
  async command(room: RoomLog, action: "enable" | "disable" | "verify") {
    if (!this.bucket) throw new Error("No bucket configured.");
    if (action !== "disable" && !this.allowed(room))
      throw new Error("Backups are unavailable for this room.");
    const old = room.record.cloud;
    if (action === "verify" && (!old?.enabled || old.label !== this.bucket.label))
      throw new Error("Enable backup first.");
    if (action !== "verify") {
      const cloud = {
        ...(old?.label === this.bucket.label
          ? old
          : { label: this.bucket.label, through: 0, count: 0 }),
        enabled: action === "enable",
      };
      room.store.save({ ...room.record, cloud });
      room.record.cloud = cloud;
    }
    this.retry.delete(room);
    if (action !== "disable") void this.sync(room, true);
    return { updated: true };
  }
  private allowed(room: RoomLog) {
    return (
      !room.stopped &&
      !room.expired &&
      !room.paused &&
      (!room.c.organization || !!room.record.permit?.cloud)
    );
  }
  async sync(room: RoomLog, verify = false) {
    const current = room.record.cloud;
    if (
      !this.bucket ||
      !current?.enabled ||
      current.label !== this.bucket.label ||
      this.busy.has(room) ||
      !this.allowed(room) ||
      (!verify &&
        ((!this.retry.has(room) && current.time && current.through >= room.events.length) ||
          (this.retry.get(room) ?? 0) > Date.now()))
    )
      return;
    if (
      !verify &&
      !this.retry.has(room) &&
      current.time &&
      !room.events
        .slice(current.through)
        .some((e) => e.data.kind === "attachment" || e.data.kind === "document")
    )
      return;
    this.busy.add(room);
    try {
      await room.store.backup(room.record, this.bucket, verify || this.retry.has(room), () =>
        this.allowed(room),
      );
      this.retry.delete(room);
    } catch {
      if (room.record.cloud === current) this.retry.set(room, Date.now() + 60000);
    } finally {
      this.busy.delete(room);
    }
  }
}
