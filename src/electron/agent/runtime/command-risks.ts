/**
 * Shell commands that always need the person's consent, with the reason in plain words.
 * PermissionEngine asks because of these rules and the approval card quotes them, so the card
 * can't give a reason the check did not have.
 */
import {
  irreversibleShellInvocations,
  type IrreversibleCommandOptions,
} from "../../../shared/irreversible-commands";
import {
  DD_PROGRAM,
  maskShellDataInPlace,
  REBOOT_PROGRAM,
  runsSensitiveShellCommand,
  SENSITIVE_SHELL_COMMAND_WORD,
} from "../../../shared/shell-network";
import type { CommandRisk } from "../../../shared/types";

const ERASES_DISK = "Can erase a disk";
const DELETES_FILES = "Deletes files for good";
const TURNS_OFF = "Turns off or restarts this computer";

const DANGEROUS_COMMAND_RULES: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-rf\b/i, reason: DELETES_FILES },
  { pattern: /\bgit\s+reset\s+--hard\b/i, reason: "Discards changes that are not committed" },
  { pattern: /\bgit\s+clean\b.*(?:^|\s)-f/i, reason: DELETES_FILES },
  { pattern: /\bmkfs(?:\.[a-z0-9_+-]+)?\b/i, reason: ERASES_DISK },
  {
    pattern: new RegExp(String.raw`\b${DD_PROGRAM}`, "i"),
    reason: "Writes raw data, which can overwrite a disk",
  },
  { pattern: /\bshutdown\b/i, reason: TURNS_OFF },
  { pattern: new RegExp(String.raw`\b${REBOOT_PROGRAM}`, "i"), reason: TURNS_OFF },
  { pattern: /\bpoweroff\b/i, reason: TURNS_OFF },
  { pattern: /\bhalt\b/i, reason: TURNS_OFF },
  { pattern: /\bdiskutil\s+erase/i, reason: ERASES_DISK },
  { pattern: /\bformat-volume\b/i, reason: ERASES_DISK },
  { pattern: /\bdel\b.*(?:^|\s)\/f\b/i, reason: DELETES_FILES },
];

// Keep disk-format detection independent of shell quoting and nesting. The command requires a
// following argument, while Swift's String(format: ...) label has a colon and is not a
// disk-format invocation. Two more uses of the word are not the program either: an option
// (`--format json`, `--output-format json`), since no program's name starts right after a
// hyphen, and a package script (`npm run format`) on the same line. In text the word goes on in
// words ("the format is"), while the program needs a drive, a path, a switch or a variable.
const DISK_FORMAT_RULE = {
  pattern:
    /(?<!-|\b(?:npm|pnpm|yarn|bun)[ \t]+(?:run[ \t]+)?)\bformat(?:\.com|\.exe)?(?=\s*$|\s+["']?(?:[a-z]:|[/$%!\\]))/i,
  reason: ERASES_DISK,
};

/** Whether a command formats a disk. `executable` has its plain data masked. */
export function isDiskFormatCommand(executable: string): boolean {
  return DISK_FORMAT_RULE.pattern.test(executable);
}

const SENSITIVE_WORD_REASONS: Record<string, string> = {
  sudo: "Runs with administrator rights",
  rm: DELETES_FILES,
  dd: "Writes raw data, which can overwrite a disk",
  mkfs: ERASES_DISK,
  diskutil: "Changes disks",
  shutdown: TURNS_OFF,
  reboot: TURNS_OFF,
  killall: "Stops programs by name",
};

/** Whether a rule for dangerous commands applies. `executable` has its plain data masked. */
export function matchesDangerousCommandRule(executable: string): boolean {
  return DANGEROUS_COMMAND_RULES.some(({ pattern }) => pattern.test(executable));
}

// The check reads a command by its name alone, so `\rm` and `/opt/homebrew/bin/rm` count too.
const NAMED_OTHERWISE =
  /(?:\\|(?:^|[\n;&|(`]|\b(?:sudo|env|xargs|exec|command))\s*[\w.~$-]*\/(?:[\w.~$-]+\/)*)(?:sudo|rm|dd|mkfs|diskutil|shutdown|reboot|killall)(?=[\s.;&|)]|$)/i;

/** How many places the card lists, unless there are more reasons than that. */
const MAX_RISKS = 4;
const MAX_EXCERPT = 160;
// Where one simple command ends. An escaped `\;` belongs to `find -exec`, `2>&1` is a redirect.
const COMMAND_END = /(?<!\\);|\n|&&|\|\|?|(?<![>&])&(?![>&])/g;

/** The simple command around a match, as it is written. */
function excerptAround(command: string, index: number): string {
  let start = 0;
  let end = command.length;
  for (const separator of command.matchAll(COMMAND_END)) {
    if (separator.index < index) start = separator.index + separator[0].length;
    else {
      end = separator.index;
      break;
    }
  }
  // A long command is cut around the match, never through it.
  const from = index - start > MAX_EXCERPT / 2 ? index - 20 : start;
  const to = Math.min(end, from + MAX_EXCERPT);
  const text = command.slice(from, to).trim();
  return `${from > start ? "…" : ""}${text}${to < end ? "…" : ""}`;
}

function everywhere(pattern: RegExp): RegExp {
  return new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`);
}

/** One place for every reason first, so many of one kind never push another kind off the card. */
function pickRisks(all: CommandRisk[]): CommandRisk[] {
  const reasons = new Set<string>();
  const firsts = all.filter(({ reason }) => !reasons.has(reason) && reasons.add(reason));
  const others = all.filter((risk) => !firsts.includes(risk));
  const picked = [...firsts, ...others.slice(0, Math.max(0, MAX_RISKS - firsts.length))];
  return all.filter((risk) => picked.includes(risk));
}

/**
 * Why a command needs consent, and the part of it that does: the risky words can sit far down a
 * long script, below what the card shows at once. `asks` is true when a rule applies, also when
 * the part could not be found: a name can be put together from quoted pieces.
 */
export function describeCommandRisks(
  command: string,
  /** Blanks out, at the same places, what the check did not ask about. */
  withoutAllowed: (command: string) => string = (text) => text,
  irreversible: IrreversibleCommandOptions = {},
): {
  asks: boolean;
  risks: CommandRisk[];
  more: number;
} {
  const risks = new Map<string, CommandRisk>();
  const add = (reason: string, text: string) => {
    // Two rules can name the same command; the first reason stands.
    if (!risks.has(text)) risks.set(text, { reason, text });
  };
  for (const text of irreversibleShellInvocations(command, irreversible)) {
    add("Can't be undone", text.length > MAX_EXCERPT ? `${text.slice(0, MAX_EXCERPT)}…` : text);
  }
  const { text: source, masked: readable } = maskShellDataInPlace(command);
  const masked = withoutAllowed(readable);
  const sensitive = runsSensitiveShellCommand(masked);
  if (sensitive) {
    for (const pattern of [SENSITIVE_SHELL_COMMAND_WORD, NAMED_OTHERWISE]) {
      for (const match of masked.matchAll(everywhere(pattern))) {
        const name = /\w+$/.exec(match[0])?.[0].toLowerCase() ?? "";
        const reason = SENSITIVE_WORD_REASONS[name];
        if (reason) {
          add(reason, excerptAround(source, match.index + match[0].length - name.length));
        }
      }
    }
  }
  for (const { pattern, reason } of [...DANGEROUS_COMMAND_RULES, DISK_FORMAT_RULE]) {
    for (const match of masked.matchAll(everywhere(pattern))) {
      add(reason, excerptAround(source, match.index));
    }
  }
  const all = [...risks.values()];
  const picked = pickRisks(all);
  return {
    asks: sensitive || all.length > 0,
    risks: picked,
    more: all.length - picked.length,
  };
}
