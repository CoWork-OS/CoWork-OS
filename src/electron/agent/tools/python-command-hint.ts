/**
 * Which Python command `run_command` should try first. Kept short: the prompt shows only the first
 * 420 characters of a tool's description, and the sentences after this one must still fit.
 *
 * Windows ships `python3.exe` and `python.exe` placeholders that only open the Microsoft Store, so
 * a first try there can cost an approval and then fail. "On Windows itself" leaves out commands in
 * a Docker container, which run in Linux.
 */
const UNIX_HINT =
  "On macOS/Linux prefer python3 for Python scripts; do not assume a python alias exists or retry python after python3 succeeded.";
const WINDOWS_HINT =
  "On Windows itself python3 may be missing or a Store placeholder: use PowerShell for simple work, or py or python if installed.";

export function pythonCommandHint(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? WINDOWS_HINT : UNIX_HINT;
}
