import type { WorkerRoleKind } from "../../../shared/types";
import { VISUAL_ANALYSIS_TOOLS, type VisualAnalysisTool } from "../../../shared/visual-consent";

/**
 * A researcher never gets the picture tools: it often carries untrusted web text, and they send
 * a file to the model provider. A delegated picture check therefore runs as a verifier, the other
 * read-only role. A verifier has a researcher's limits (no shell, network, connector or write)
 * and may look at pictures under saved consent; the only thing it lacks is `swarm_note`.
 *
 * Without a vision hint or a picture tool in the prompt, one rule decides: a picture must be the
 * direct object of a verb such as "look at" or "check", with only the words of `FILLER` between
 * them. "Look at the code that renders logo.png" and "review the Docker image" are other work.
 * When in doubt the role stays. All patterns run on folded text: lower case, no accents.
 */

const PICTURE = "@picture";
const PDF = "@pdf";
const PICTURE_FILE = /[^\s./\\]\.(?:png|jpe?g|webp|gif|bmp)(?![a-z0-9_])/;
const PDF_FILE = /[^\s./\\]\.pdf(?![a-z0-9_])/;
const CODE_FILE = /[^\s./\\]\.(?:[cm]?[jt]sx?|py|go|rs|java|swift|cpp|cs|rb|sh)(?![a-z0-9_])/;

// English: verb, filler, object.
/** An instruction, not "how the docs describe the screenshots" or "the grid view". */
const LOOK =
  "(?:look(?:ing)?(?:\\s\\w{1,20})?\\sat|(?<=^\\s*|\\b(?:and|then|please)\\s|[,:]\\s)(?:describe|view))";
const JUDGE_LAYOUT = `(?:${LOOK}|check|inspect|compare|review|verify|validate|judge|evaluate|assess|analy[sz]e|examine|rate|critique)`;
/** Reading a picture needs the picture tool; reading a PDF does not. */
const JUDGE = `(?:${JUDGE_LAYOUT}|read|open|transcribe|ocr)`;
const FILLER =
  "(?:(?:the\\s)?(?:visual\\s|image\\s|picture\\s|overall\\s)?(?:quality|look|appearance|light|lighting|shadows?|colou?rs?|composition|sharpness|realism|details?|differences?|hands?|faces?|background)\\s(?:of|in|between)\\s)?" +
  "(?:(?:the|these|those|this|both|all|each|every|of|my|our|your|and|two|three|four|five|six|\\d{1,4}|first|last|final|new|latest|rendered|downloaded|generated|extracted|exported|captured|saved|attached|resulting|output|sample|preview|still|video|before|after|visual|\\w{2,20}ly)[\\s-]){0,6}";
const PICTURE_WORDS = "(?:frames?|screenshots?|pictures?|photos?|renders|renderings?)";
const NAMED_PICTURE =
  `(?:(?:${PICTURE_WORDS}|images?|files?)\\b)?[\\s:("'\`*-]{0,8}${PICTURE}` +
  "(?!(?:'s)?\\s(?:references?|usages?|code|component|loader|imports?|file|handling|exports?)\\b)";
/** "Frame rate" and "image component" are not pictures, so only these may follow the word. */
const PICTURE_ENDS =
  "\\b(?=\\s*(?:$|[,:)(\\n-]|(?:in|from|of|for|and|under|at|with|on|to|by|then|as|closely|carefully|visually|independently)\\b))";

const start = (verb: string) => `\\b${verb}[\\s:]`;
const LOOK_AT_FILE = new RegExp(start(LOOK) + FILLER + NAMED_PICTURE);
const JUDGE_FILE = new RegExp(start(JUDGE) + FILLER + NAMED_PICTURE);
const LOOK_AT_PICTURES = new RegExp(start(LOOK) + FILLER + PICTURE_WORDS + PICTURE_ENDS);
const JUDGE_PICTURES = new RegExp(
  `${start(JUDGE)}${FILLER}(?:${PICTURE_WORDS}|images?)${PICTURE_ENDS}`,
);
const JUDGE_WHETHER = new RegExp(
  `${start(JUDGE)}(?:that|whether|if)\\s${FILLER}(?:${NAMED_PICTURE}|(?:${PICTURE_WORDS}|images?)\\s(?:are|is|shows?|looks?|have|has)\\b)`,
);
/** Refers back to files named elsewhere in the prompt. */
const LOOK_AT_THEM = new RegExp(
  `${start(LOOK)}(?:it|them|both|each|all|these|those)\\b|\\b(?:bunlara|onlara|ikisine) bak(?:in|iniz|ip)?\\b`,
);

// Turkish: object, filler, verb.
const TR_LOOK = "bak(?:in|iniz|ip|arak)?\\b";
const TR_JUDGE = `(?:${TR_LOOK}|(?:incele(?:yin|yip|yerek)?|kontrol (?:et|edin|edip)|degerlendir(?:in|ip)?|karsilastir(?:in|ip)?)\\b)`;
const TR_FILLER =
  "\\s(?:(?:dikkatlice|yakindan|iyice|tekrar|tek|gorsel|olarak|bagimsiz|ayri|kalite\\w*|isi[gk]\\w*|renk\\w*|gorunum\\w*)\\s){0,4}";
const TR_FILE = `${PICTURE}(?:'\\w+)?(?:\\s(?:dosya|kare|resim|goruntu|gorsel|fotograf)\\w*)?`;
const TR_PICTURES =
  "\\b(?:kareler\\w*|ekran goruntu(?:ler\\w*|su\\w*|ye|yu)|goruntuler\\w*|gorseller\\w*|resimler\\w*|fotograflar\\w*)";
const TR_ONE_PICTURE = "\\b(?:kare(?:nin|yi|ye)|resm(?:i|e|in)|fotograf(?:i|a|in))";
const TR_JUDGE_FILE = new RegExp(
  `${TR_FILE}${TR_FILLER}${TR_JUDGE}|\\b${TR_JUDGE}\\s?:\\s*${PICTURE}`,
);
const TR_LOOK_AT_PICTURES = new RegExp(TR_PICTURES + TR_FILLER + TR_LOOK);
const TR_JUDGE_PICTURES = new RegExp(`(?:${TR_PICTURES}|${TR_ONE_PICTURE})${TR_FILLER}${TR_JUDGE}`);

/** What one can only see. "Check the frames" alone says too little about which frames. */
const SEEN_IN_PICTURES =
  /\b(?:lighting|lit|shadows?|colou?rs?|artifacts?|flicker\w*|clipping|clipped|noise|noisy|grainy?|blur\w*|sharp\w*|composition|framing|exposure|contrast|visual\w*|quality|realis\w*|cut off|cropped|overlap\w*|overflow\w*|misalign\w*|aligned|visible|distort\w*|pixelat\w*|readable|legible|defects?|flaws?|glitch\w*|appearance|layout|seams?|tearing|banding|aliasing|looks? (?:right|like|real|natural|good|wrong|off|ok))\b|\b(?:kusur|isik|golge|titre|bulanik|keskin|kalite|renk|tasma|tasiyor|kesil|kirpil|gercekci|bozuk|bozul|gorunuyor|okunakli|hizala|artefakt|kompozisyon)\w*/;
/** Work about the file rather than about what it shows. */
const ABOUT_THE_FILES =
  /\b(?:exist\w*|metadata|dimensions?|resolutions?|sizes|formats?|names|naming|checksums?|how many|how to|count|alt text|captions?|licen[cs]es?|organi[sz]ed|referenced|usages?|unused|references? to)\b|\b(?:is|are|gets?) (?:\w{1,20} )?(?:used|loaded|imported|generated|defined|mentioned)\b|\bfile ?(?:size|name)s?\b|\bmissing (?:files?|frames?|screenshots?|pictures?|images?|photos?)\b|\bkac (?:tane|adet|kare|resim|goruntu|fotograf)|\bdosya (?:ad|boyut)\w*|\b(?:isimleri|listele|cozunurlu|mevcut)\w*/;
/** Frames, images and "kare" are also words for code and data. */
const CODE_OR_DATA =
  /\bsrc\/|\b(?:code|codebase|implement\w*|functions?|repos?|repository|callers?|(?:call ?|back)?stacks?|(?:stack |back)?traces?|data ?frames?|pandas|iframes?|html|css|components?|uploads?|uploader|docker\w*|api|handlers?|modules?|parsers?|schemas?|database|buffers?|packets?|protocols?|ethernet|websockets?|decoders?|encoders?|profilers?|debugger|kod(?:u\w*|un\w*|lar\w*|da\w*)?|kaynak kod\w*|fonksiyon\w*|bilesen\w*|yigin\w*|yukleme\w*|veri cerceve\w*)\b/;

// PDF pages. Text is read without the picture tools, so asking for text needs a look-based reason.
const LOOK_AT_PAGES = new RegExp(
  `${start(LOOK)}${FILLER}(?:pdf\\s)?pages?\\b|(?:${PDF}|\\bpdf)(?:'\\w+)?\\s(?:\\w{1,20}\\s)?sayfa\\w*${TR_FILLER}${TR_LOOK}`,
);
const JUDGE_PDF = new RegExp(
  `${start(JUDGE_LAYOUT)}${FILLER}["'\`]?(?:${PDF}|(?:pdf\\s)?pages?\\b|(?:page\\s|visual\\s)?(?:layout|typography|appearance|design)\\b)|${PDF}(?:'\\w+)?\\s(?:\\w{1,20}\\s){0,3}${TR_JUDGE}`,
);
const PDF_APPEARANCE =
  /\blayout\b|\bvisually\b|\bvisual (?:check|review|inspection)\b|\btypograph\w*|\bappearance\b|\blooks? (?:right|like|good|ok)\b|\brendered\b|\bscanned\b|\bsayfa duzeni\w*|\bgorunum\w*|\bgorsel olarak\b|\btaranmis\b/;
const TEXT_WORK =
  /\b(?:text|extract\w*|summar\w*|transcri\w*|metin\w*|metni\w*|ozet\w*|cikar\w*)\b/;

const WEB_WORK =
  /\bhttps?:\/\/|\bweb_(?:search|fetch)\b|\b(?:search|browse|google)\b[^.\n]{0,60}\b(?:web|websites?|internet|online)\b|\b(?:research|find|look up|fetch)\b[^.\n]{0,60}\b(?:internet|online)\b|\b(?:on|from) the (?:web|internet)\b|\bofficial sources?\b|\binternet(?:'?ten?| uzerinden?| aramasi)\b|\bweb(?:'?den?| aramasi)\b/;

/** From a negation to the end of the sentence, or to a word that starts something else. */
const NEGATED =
  /\b(?:do not|don't|never|without|avoid|no)\b(?:(?!\b(?:but|then|instead|and|rather)\b|,\s*(?:look|just|only|use (?:analyze_image|read_pdf_visual))\b|[.!?;](?:\s|$)|\n)[\s\S])*/g;
const TR_NEGATED =
  /\b(?:web|internet|analyze_image|read_pdf_visual)\w{0,10}(?:'\w{1,10})?(?: (?!(?:ve|ara|bul|ama)\b)\w{1,20}){0,4}? (?:(?:kullanma|yapma|bakma|girme|calistirma|degistirme)(?:dan|yin|yiniz)?\b|arama(?=\s*(?:[,.;!]|$)| veya\b| ya da\b))/g;

const TOOL = `(${VISUAL_ANALYSIS_TOOLS.join("|")})`;
const USE_TOOL = new RegExp(
  `(?<!\\b(?:that|which) )\\b(?:use|using|with|via|call|run)\\b[^.\\n]{0,40}\\b${TOOL}\\b|\\b${TOOL}\\b(?:'\\w+)? (?:ile|kullan|cagir|arac)`,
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

/** Drops what the prompt says not to do, and collects the picture tools named there. */
function withoutNegated(text: string): { text: string; forbidden: Set<string> } {
  const forbidden = new Set<string>();
  const drop = (span: string) => {
    for (const tool of VISUAL_ANALYSIS_TOOLS) if (span.includes(tool)) forbidden.add(tool);
    return " ";
  };
  const kept = text
    // A list may wrap: "edit files,\nor search the web".
    .replace(/\n(?=(?:or|nor)\b)|(?<=,)\n/g, " ")
    .replace(NEGATED, (span) => {
      // "Do not run commands, edit files, or search the web" is one list. "Do not guess, search
      // the web" and "no captions, so search the web" are not.
      const comma = span.indexOf(",");
      const isList = !/^no\b/.test(span) && /\b(?:or|nor)\b/.test(span);
      const end = comma < 0 || isList ? span.length : comma;
      return drop(span.slice(0, end)) + span.slice(end);
    })
    .replace(TR_NEGATED, drop);
  return { text: kept, forbidden };
}

/** The picture tool a delegated prompt needs, or undefined when it is other work. */
export function pictureToolForDelegation(
  prompt: string,
  capabilityHint?: string,
): VisualAnalysisTool | undefined {
  const { text: asked, forbidden } = withoutNegated(fold(String(prompt || "")));
  // Work that also needs the web or swarm notes keeps the role it was given.
  if (WEB_WORK.test(asked) || /\bswarm_note\b/.test(asked)) return;

  const text = markFiles(asked);
  const hasPicture = text.includes(PICTURE);
  const hasPdf = text.includes(PDF);
  const aboutCode = CODE_OR_DATA.test(text) || CODE_FILE.test(text);
  const allowed = (tool: VisualAnalysisTool) => (forbidden.has(tool) ? undefined : tool);

  const used = USE_TOOL.exec(text);
  if (used && (hasPicture || hasPdf || !aboutCode)) {
    return allowed((used[1] ?? used[2]) as VisualAnalysisTool);
  }
  if (
    String(capabilityHint || "")
      .trim()
      .toLowerCase() === "vision"
  ) {
    return allowed(hasPdf && !hasPicture ? "read_pdf_visual" : "analyze_image");
  }

  const seen = SEEN_IN_PICTURES.test(text);
  const textWork = TEXT_WORK.test(text);
  // A list after a colon belongs to the sentence before it.
  for (const sentence of text.replace(/:\s+/g, ": ").split(/[.!?;](?=\s|$)|\n[^\S\n]*\n/)) {
    if (LOOK_AT_FILE.test(sentence)) return allowed("analyze_image");
    if (/@pdf|\bpdf\b/.test(sentence)) {
      const looks = PDF_APPEARANCE.test(sentence)
        ? JUDGE_PDF.test(sentence)
        : !textWork && LOOK_AT_PAGES.test(sentence);
      if (looks) return allowed("read_pdf_visual");
    }
    if (ABOUT_THE_FILES.test(sentence)) continue;
    if (
      JUDGE_FILE.test(sentence) ||
      TR_JUDGE_FILE.test(sentence) ||
      (seen && sentence.includes(PICTURE) && JUDGE_WHETHER.test(sentence))
    ) {
      return allowed("analyze_image");
    }
    // Pictures that are only described may be code or data.
    if (aboutCode) continue;
    if (
      LOOK_AT_PICTURES.test(sentence) ||
      TR_LOOK_AT_PICTURES.test(sentence) ||
      (hasPicture && LOOK_AT_THEM.test(sentence)) ||
      ((seen || hasPicture) &&
        (JUDGE_PICTURES.test(sentence) || TR_JUDGE_PICTURES.test(sentence))) ||
      (seen && JUDGE_WHETHER.test(sentence))
    ) {
      return allowed("analyze_image");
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
