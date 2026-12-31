// The same listing format on Linux and macOS. A timestamp alone survives a copy with
// preserved dates. Device, inode and status change time also change on replacement.
export const GNU_FILE_STAT = "%s %T@-%D-%i-%C@";
export const BSD_FILE_STAT = "%z %Fm-%d-%i-%Fc";

// The version is also used in a preview file name. Keep only the numeric fields and dashes.
export function readRemoteStat(record: string) {
  const match =
    /^(\d{1,15}) (-?\d{1,12}(?:\.\d{1,12})?-\d{1,20}-\d{1,20}--?\d{1,12}(?:\.\d{1,12})?) (?:\.\/)?(.+)$/s.exec(
      record,
    );
  if (!match) throw new Error("The machine sent an unreadable list of files.");
  return { bytes: Number(match[1]), stamp: match[2], name: match[3] };
}

// File ages follow mtime, even when status metadata changes later.
export const modifiedSeconds = (stamp: string) => Number.parseFloat(stamp);
