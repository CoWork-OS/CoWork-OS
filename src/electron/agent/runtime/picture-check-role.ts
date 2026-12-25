import type { WorkerRoleKind } from "../../../shared/types";
import { VISUAL_ANALYSIS_TOOLS, type VisualAnalysisTool } from "../../../shared/visual-consent";

/**
 * A researcher never gets the picture tools: it often carries untrusted web text, and they send
 * a file to the model provider. A delegated picture check therefore runs as a verifier, the other
 * read-only role. A verifier has a researcher's limits (no shell, network, connector or write)
 * and may look at pictures under saved consent; the only thing it lacks is `swarm_note`.
 */

const PICTURE = "@picture";
const PDF = "@pdf";
const PICTURE_FILE = /[^\s./\\]\.(?:png|jpe?g|webp|gif|bmp)(?![a-z0-9_])/;
const PDF_FILE = /[^\s./\\]\.pdf(?![a-z0-9_])/;
const CODE_FILE = /[^\s./\\]\.(?:[cm]?[jt]sx?|py|go|rs|java|swift|cpp|cs|rb|sh)(?![a-z0-9_])/;
const CODE_WORK =
  /\b(?:src\/|codebase|source code|implement\w*|functions?|repo(?:sitory)?|callers?|kaynak kod\w*)/;

// Verbs that mean looking, and verbs that only do when their object is a picture.
const LOOK =
  /\blook(?:s|ing)?(?: \w+)? at\b|\bview\b|\bsee\b|\bdescribe\b|\bvisually\b|\blooks? like\b|\bbak(?:in|iniz|ip|arak|ar|sin|mak)?\b|\bgorsel olarak\b|\bbetimle\w*|\btarif et\w*/;
const INSPECT =
  /\b(?:check|inspect|compare|review|verify|validate|judge|evaluate|assess|analy[sz]e|examine|read|transcribe|ocr)\b|\b(?:incele|karsilastir|degerlendir|dogrula)\w*|\bkontrol\b|\boku(?:yun|yup)?\b/;
const LOOK_AT_THE_FILES =
  /\blook(?:ing)?(?: \w+)? at (?:it|them|both|each|all|these|those|the (?:\w+ )?(?:frames?|pictures?|images?|screenshots?|photos?|renders?))\b|\b(?:bunlara|onlara|ikisine|karelere|resimlere|goruntulere|gorsellere|fotograflara) bak/;

// Work about the file rather than about what it shows.
const FILE_REFERENCES =
  /\b(?:is|are|gets?) (?:\w+ )?(?:used|referenced|loaded|imported|generated|defined)\b|\breferences? to\b|\breferences? @picture|\busages?\b|\bunused\b|\bnerede\w* (?:kullanil|gec|yuklen)\w*/;
const FILE_FACTS =
  /\bexists?\b|\bexistence\b|\bfile ?(?:sizes?|names?)\b|\bmetadata\b|\bdimensions?\b|\bchecksums?\b|\bvar mi\b|\bmevcut\b|\bdosya boyut\w*/;

const PDF_PAGES = /\bpages?\b|\bsayfa\w*/;
const PDF_APPEARANCE =
  /\blayout\b|\bvisually\b|\bvisual (?:check|review|inspection)\b|\btypograph\w*|\bappearance\b|\blooks? (?:right|like|good|ok)\b|\brendered\b|\bscanned\b|\bsayfa duzeni\w*|\bgorunum\w*|\bgorsel olarak\b|\btaranmis\b/;

const WEB_WORK =
  /\bhttps?:\/\/|\bweb_(?:search|fetch)\b|\b(?:search|browse|google)\b[^.\n]{0,60}\b(?:web|websites?|internet|online)\b|\b(?:research|find|look up|fetch)\b[^.\n]{0,60}\b(?:internet|online)\b|\b(?:on|from) the (?:web|internet)\b|\bofficial sources?\b|\binternet(?:'?ten?| uzerinden?| aramasi)\b|\bweb(?:'?den?| aramasi)\b/;
const NO_WEB_WORK =
  /\b(?:do not|don't|never|without|no)\b(?:(?!\b(?:and|but|then|instead)\b)[^.,;:\n]){0,40}\b(?:web|websites?|internet|online|web_search|web_fetch)\b|\b(?:web|internet)(?:'?\w+)?(?: \w+){0,2} (?:kullanma|yapma|bakma|girme)(?:dan|yin|yiniz)?\b/g;

const TOOL = `(${VISUAL_ANALYSIS_TOOLS.join("|")})`;
const USE_TOOL = new RegExp(
  `\\b(?:use|using|with|via|call|run)\\b[^.\\n]{0,40}\\b${TOOL}\\b|\\b${TOOL}\\b(?:'\\w+)? (?:ile|kullan|cagir|arac)`,
);
const AVOID_TOOL = new RegExp(
  `\\b(?:do not|don't|never|without)(?: \\w+){0,3} ${TOOL}\\b|\\b${TOOL}\\b(?:'\\w+)? kullanma(?:dan|yin|yiniz)?\\b`,
);

/** Lower case without accents, so "İncele" and "incele", "karşılaştır" and "karsilastir" match. */
function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/[‘’]/g, "'");
}

/** File names become markers: "kontrol-kare-024.png" must not read as the verb "kontrol". */
function markFiles(text: string): string {
  return text.replace(/[^\s"'`(),;]+/g, (token) => {
    const marker = PICTURE_FILE.test(token) ? PICTURE : PDF_FILE.test(token) ? PDF : undefined;
    return marker ? marker + (/[.!?:]$/.exec(token)?.[0] ?? "") : token;
  });
}

/** The picture tool a delegated prompt needs, or undefined when it is other work. */
export function pictureToolForDelegation(
  prompt: string,
  capabilityHint?: string,
): VisualAnalysisTool | undefined {
  const folded = fold(String(prompt || ""));
  // Work that also needs the web or swarm notes keeps the role it was given.
  if (WEB_WORK.test(folded.replace(NO_WEB_WORK, " ")) || /\bswarm_note\b/.test(folded)) return;
  if (AVOID_TOOL.test(folded)) return;

  const text = markFiles(folded);
  const hasPicture = text.includes(PICTURE);
  const hasPdf = text.includes(PDF);

  const used = USE_TOOL.exec(text);
  const aboutCode = CODE_WORK.test(text) || CODE_FILE.test(text);
  if (used && (hasPicture || hasPdf || !aboutCode)) {
    return (used[1] ?? used[2]) as VisualAnalysisTool;
  }
  if (
    String(capabilityHint || "")
      .trim()
      .toLowerCase() === "vision"
  ) {
    return hasPdf && !hasPicture ? "read_pdf_visual" : "analyze_image";
  }

  for (const sentence of text.split(/[.!?;](?=\s|$)|\n\s*\n/)) {
    if (FILE_REFERENCES.test(sentence)) continue;
    const looks = LOOK.test(sentence);
    const inspects = looks || INSPECT.test(sentence);
    if (sentence.includes(PICTURE) && (looks || (inspects && !FILE_FACTS.test(sentence)))) {
      return "analyze_image";
    }
    if (hasPicture && LOOK_AT_THE_FILES.test(sentence)) return "analyze_image";
    if (
      /@pdf|\bpdf\b/.test(sentence) &&
      ((looks && PDF_PAGES.test(sentence)) ||
        (inspects && sentence.includes(PDF) && PDF_APPEARANCE.test(sentence)))
    ) {
      return "read_pdf_visual";
    }
  }
  return;
}

/**
 * The role for a delegated picture check: a researcher becomes a verifier. Every other role stays,
 * and so does a researcher whose parent may not use the tool, since its verifier could not either.
 */
export function resolvePictureCheckRole(params: {
  role: WorkerRoleKind;
  prompt: string;
  capabilityHint?: string;
  parentMayUse: (tool: VisualAnalysisTool) => boolean;
}): WorkerRoleKind {
  if (params.role !== "researcher") return params.role;
  const tool = pictureToolForDelegation(params.prompt, params.capabilityHint);
  return tool && params.parentMayUse(tool) ? "verifier" : params.role;
}
