/**
 * Whether a task asks to use a common Linux app on its screen.
 *
 * Such a name is a desktop request when the task opens the app or acts on its screen. Alone it
 * can be a command or a file format: "convert it with LibreOffice", "write a GIMP plug-in".
 */

const APP_NAME =
  /\b(?:gedit|gnome (?:text editor|calculator|files|settings|terminal)|mousepad|pluma|kwrite|nautilus|thunar|nemo|galculator|kcalc|libreoffice(?: (?:writer|calc|impress|draw))?|gimp|inkscape|evince|okular|thunderbird|konsole|xterm|keepassxc)\b/gi;
const OPENS_IT = /\b(?:open|launch|activate|focus|switch to|operate)\s+(?:the\s+)?$/i;
const IN_IT = /\s(?:in|into|on)\s+(?:the\s+)?$/i;
const USES_IT = /\b(?:in|use)\s+(?:the\s+)?$/i;
const OPENS_OR_ACTS = /\b(?:open|click|tap|press|type|scroll|toggle)\b/i;
const ACTS = /\b(?:click|tap|press|type|scroll|toggle)\b/i;
/** The name ends its clause here, so it isn't part of something longer ("LibreOffice documents"). */
const STANDS_ALONE =
  /^["'”’)\]]*(?:\s*$|\s*[,;:!?]|\.(?:\s|$)|\s+[(&–—]|\s+(?:and|or|then|to|for|from|with|without|on|in|at|by|as|so|if|when|while|until|before|after|via|using|but|is|now|again|first|instead|please|only|click|press|tap)\b)/i;

/** The sentence around the name. A dot inside a word, such as "logo.png", doesn't end one. */
function sentences(text: string): string[] {
  return text.split(/\n|\.\s/);
}

export function asksForLinuxApp(taskText: string): boolean {
  return sentences(taskText).some((sentence) =>
    [...sentence.matchAll(APP_NAME)].some((match) => {
      const before = sentence.slice(0, match.index);
      const after = sentence.slice(match.index + match[0].length);
      if (STANDS_ALONE.test(after)) {
        if (OPENS_IT.test(before)) return true;
        if (IN_IT.test(before) && OPENS_OR_ACTS.test(before)) return true;
      }
      return USES_IT.test(before) && ACTS.test(after);
    }),
  );
}
