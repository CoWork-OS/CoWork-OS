import { randomUUID } from "node:crypto";
import { z } from "zod";
import { MAX_STANDBYS } from "../../shared/device-run";
import type { Run } from "./device-run-record";
import type { RoomBucket } from "./room-bucket";
import type { RunVault } from "./room-store";

const receipt = z
  .object({
    workers: z.number().int().min(0).max(12),
    term: z.number().int().positive(),
  })
  .strict();
const replacements = z
  .array(
    receipt.extend({
      profile: z.string().regex(/^[a-f0-9]{12}$/),
      nonce: z.string().uuid(),
    }),
  )
  .max(MAX_STANDBYS + 1);

type Seen = z.infer<typeof receipt> & { version: string; seen: number };
type Standby = { slot: number; recovered?: string; workers?: number };

// Check-ins are advisory. A receipt can never extend a lease. Numbered
// profiles have independent objects, so a failed read affects only one row.
// Kit replacements are unknown at creation. Keep a bounded, encrypted list
// of their latest receipts with independent freshness tokens.
export class RunPresence {
  private announced = -Infinity;
  private checked = -Infinity;
  private checking = false;
  private slots: number[];
  private presence = new Map<number | string, Seen>();
  private alias: string;
  constructor(
    private vault: RunVault,
    private ticket: string,
    private slot: number,
    private count: number,
    box: string,
    private now: () => number,
  ) {
    this.slots = Array.from({ length: count }, (_, i) => i + 1).filter(
      (slot) => slot !== this.slot,
    );
    this.alias = vault.runObjectId("replacement:" + ticket + ":" + box).slice(0, 12);
  }
  private id(slot: number) {
    // Preserve the receipt used by an existing, single standby.
    const suffix = this.count === 2 && slot === 2 ? "" : ":" + slot;
    return this.vault.runObjectId("standby:" + this.ticket + suffix);
  }
  private decode(id: string, data: Buffer): unknown {
    return JSON.parse(this.vault.openRunObject(id, data).toString("utf8"));
  }
  async announce(bucket: RoomBucket, run: Run) {
    if (run.continuity?.role !== "standby" || this.now() - this.announced < 15000) return;
    const id = this.id(this.slot);
    const payload = {
      workers: run.members.filter((m) => !m.deviceId.startsWith("unmapped:")).length,
      term: run.continuity.term,
    };
    const item = { ...payload, profile: this.alias, nonce: randomUUID() };
    for (let attempt = 0; ; attempt++) {
      const saved = await bucket.checkpoint(id);
      const others = !this.slot && saved ? replacements.parse(this.decode(id, saved.data)) : [];
      if (others.some((r) => r.nonce === item.nonce)) break;
      const body = this.slot
        ? payload
        : [
            item,
            ...others
              .filter((r) => r.profile !== item.profile && r.term === item.term)
              .slice(0, MAX_STANDBYS),
          ];
      const data = this.vault.sealRunObject(id, Buffer.from(JSON.stringify(body)));
      try {
        await bucket.replaceCheckpoint(id, data, saved?.version);
        break;
      } catch (error) {
        if (this.slot || attempt >= MAX_STANDBYS) throw error;
        // A concurrent replacement may have appended its own receipt.
        const current = await bucket.checkpoint(id);
        if (!current || current.version === saved?.version) throw error;
      }
    }
    this.announced = this.now();
  }
  async check(bucket: RoomBucket) {
    if (this.checking || this.now() - this.checked < 10000) return;
    this.checked = this.now();
    this.checking = true;
    try {
      await Promise.allSettled(
        [...this.slots, 0].map(async (slot) => {
          const id = this.id(slot);
          const saved = await bucket.checkpoint(id);
          if (!saved) return;
          const value = this.decode(id, saved.data);
          if (slot) {
            this.note(slot, saved.version, receipt.parse(value));
          } else {
            const entries = replacements.parse(value);
            for (const key of this.presence.keys())
              if (typeof key === "string" && !entries.some((r) => r.profile === key))
                this.presence.delete(key);
            for (const entry of entries)
              if (entry.profile !== this.alias) this.note(entry.profile, entry.nonce, entry);
          }
        }),
      );
    } finally {
      this.checking = false;
    }
  }
  private note(slot: number | string, version: string, payload: z.infer<typeof receipt>) {
    if (this.presence.get(slot)?.version !== version)
      this.presence.set(slot, { ...payload, version, seen: this.now() });
  }
  report(term: number) {
    const workers = (key: number | string) => {
      const status = this.presence.get(key);
      return status?.term === term && this.now() - status.seen < 45000 ? status.workers : undefined;
    };
    const rows: Standby[] = this.slots.map((slot) => ({ slot, workers: workers(slot) }));
    for (const key of this.presence.keys())
      if (typeof key === "string" && workers(key) !== undefined)
        rows.push({ slot: 0, recovered: key, workers: workers(key) });
    return rows;
  }
}
