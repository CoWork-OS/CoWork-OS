/**
 * Time limit for a test that reads every source file. Security software can check each file
 * as it is opened, and reads wait for it: a scan that normally takes under a second took 32
 * seconds during a full run on a Mac with Microsoft Defender.
 */
export const SOURCE_SCAN_TIMEOUT_MS = 120_000;
