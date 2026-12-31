import { createHash } from "node:crypto";
import { permit } from "../../shared/room-organization";
import type { Charter } from "../../shared/team-room";
import { signedBytes, verifyRoom } from "./room-store";
export const hash = (c: Charter) => createHash("sha256").update(signedBytes(c)).digest("hex");
export const permitDuration = 180000;
export function checkPermit(c: Charter, raw: unknown) {
  const token = permit.parse(raw);
  if (
    !c.organization ||
    token.organization.authority !== c.organization.authority ||
    token.organization.id !== c.organization.id ||
    token.room !== c.id ||
    token.digest !== hash(c) ||
    token.issued > Date.now() + 30000
  )
    throw new Error("Wrong organization approval.");
  const { signature, ...body } = token;
  verifyRoom(c.organization.authority, body, signature);
  return token;
}

export function permittedDirectory(ref: Charter["organization"]) {
  const key = process.env.COWORK_ROOM_AUTHORITY_KEY,
    id = process.env.COWORK_ROOM_ORGANIZATION_ID;
  if (!id && !key) return true;
  return !!key && ref?.authority === key && (!id || ref.id === id);
}
