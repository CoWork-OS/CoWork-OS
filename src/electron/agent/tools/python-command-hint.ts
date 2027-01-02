/**
 * Which Python command `run_command` should try first. The macOS and Linux sentence stays on
 * Windows too, because a task there can run its commands on another computer.
 */
const UNIX_HINT =
  "On macOS/Linux prefer python3 for Python scripts; do not assume a python alias exists or retry python after python3 succeeded.";

/**
 * Windows ships `python3.exe` and `python.exe` placeholders that only open the Microsoft Store,
 * so a first try there costs an approval and then fails.
 */
const WINDOWS_HINT =
  "On Windows python3 is often missing or only a Microsoft Store placeholder that runs nothing, so do not try it first: use PowerShell for simple work such as reading, counting or converting files, and for a Python script use py, or python if py is missing, when Python is installed. If one of them fails as not found or points to the Microsoft Store, Python is not installed; do not try the other names.";

export function pythonCommandHint(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? `${UNIX_HINT} ${WINDOWS_HINT}` : UNIX_HINT;
}
