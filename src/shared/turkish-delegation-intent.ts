/**
 * Whether a Turkish sentence asks for sub-agents. It needs its own rules because Turkish puts
 * the verb last ("iki alt ajan başlat"), marks the agent's role with a suffix ("alt ajana",
 * "alt ajanla") and negates inside the verb ("başlatma"). So the English rules, which look for
 * a verb before the agent and drop what follows a "not", cannot be translated word for word.
 *
 * Only affirmative request forms of a verb are listed, which leaves out negations, questions and
 * descriptions. Sub-agents are also a feature people write about ("alt ajanlara simge ver"), so
 * free words may stand between agent and verb only when the agent is counted ("iki alt ajana").
 */

/**
 * Lower case without Turkish letters. All four of İ, I, ı and i become "i", because `\b` and /i
 * handle none of them, and because people also type "baslat" for "başlat".
 */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/’/g, "'");
}

// From here on, words are written folded: "gorevlendir" is "görevlendir".
const KIND = "(?:ayri|farkli|paralel|bagimsiz|yardimci)";
const NUMBER =
  "(?:\\d+|(?<!tek )bir|iki|uc|dort|bes|alti|yedi|sekiz|dokuz|on|birkac|bircok|birden fazla|cok sayida)";
const COUNT = `\\b(?:${NUMBER} (?:(?:tane|adet|yeni|${KIND}) )*|${KIND} )`;
const NOUN = "(?:ajan|agents?)";
const SUB_AGENT = `\\b(?:alt|sub)[ -]?${NOUN}`;
const COUNTED = `${COUNT}(?:${SUB_AGENT}|${NOUN})`;
/** "Ajan" alone must be counted, plural or used: "ajanı çalıştır" can mean any program. */
const AGENT = `(?:${SUB_AGENT}|${COUNTED}|(?<!\\b(?:user|ssh|tek|bir)[ -])\\b${NOUN}(?='?l[ae]r| kullan))`;

// The agent's role: what is started, who receives work, or what the work is done with.
const OBJECT = "'?(?:l[ae]r)?[iu]?";
const RECEIVER = "(?:'?(?:l[ae]r)?a|'?lere|'e)";
const INSTRUMENT = "(?:'?(?:l[ae]r)?l[ae]|(?:'?l[ae]r)? (?:ile|araciligiyla))";
const SOURCE = "'?(?:l[ae]r)?d[ae]n";

const START =
  "(?:baslat|calistir|kullan|gorevlendir|cagir|ata|devreye (?:al|sok)|spawn(?:la| e[dt]))";
const CREATE = "(?:olustur|ac|yarat)";
const SPLIT = "(?:bol|bolustur|dagit|paylastir)";
const HAND_OVER = `(?:${SPLIT}|yaptir|(?:ince|denet)let|dogrulat|(?:arastir|calistir)t|yazdir|hazirlat|devre[dt]|delege e[dt]|\\S+ ettir)`;
const GIVE = "(?:ver|ata|birak|aktar)";
const WORK =
  "(?:yap|calis|calistir|arastir|incele|oku|yaz|tara|topla|bul|hazirla|uret|olustur|gelistir|" +
  "duzelt|duzenle|coz|cevir|karsilastir|dogrula|denetle|ozetle|tamamla|bitir|hallet|hizlandir|yurut|ilerle|ustlen|" +
  "(?:kontrol|test|render|analiz) e[dt]|render al)";

const ADVERBS =
  "(?:(?:da|de|daha|paralel(?: olarak)?|ayni anda|ayri ayri|birlikte|hemen|simdi|lutfen|mutlaka) )*";
/** Any word except one that starts another clause ("bitince", "çalışırken") or a comparison. */
const WORD =
  "(?!\\S*(?:[iu]nc[ae]|ken|rs[ae]|\\S[dt][iu]g\\S*|(?<!d)[ae]n)\\b|" +
  "(?:ilgili|ait|degil|yerine|uyumlu|arasi\\S*|ayni(?! anda))\\b)\\S+ ";
const WORDS = `(?:${WORD}){0,6}`;
const THINGS = "(?:(?:bu |su )?(?:bunu|bunlari|isi|hepsini|\\S+l[ae]ri) )?";
const TASK =
  "(?:(?:bir|birer|su) )?(?:bunu|bunlari|is|isi|isleri|gorev|gorevi|gorevini|gorevleri|gpu\\S*) ";

/** "başlat", "başlatın", "başlatalım", "başlatır mısın", "başlatabilir misin", "başlatmanı istiyorum". */
const YOU = "m[iu]s[iu]n(?:[iu]z)?";
const REQUEST =
  `(?:y?[iu]n(?:[iu]z)?|y?[ae]l[iu]m|y?[aeiu]?r ${YOU}|y?[ae]bilir ${YOU}|` +
  "m[ae]n[iu](?:z[iu])? (?:istiyorum|isterim|rica ed\\S+))?";
/** In "kullanarak yap" and "başlatıp böl" the last verb says whether it is a request. */
const NOT_NEGATED = `(?!${START}m[ae]|yapma\\b|\\S+m[ae],)`;
const THEN = `(?:y?(?:[ae]r[ae]k|[iu]p),? (?:${NOT_NEGATED}${WORD}){0,8}(?:${WORK}|${HAND_OVER}|${GIVE}))?`;
/** Not when the words are named, asked about or taken back: "alt ajan kullan dediğimde". */
const SAID =
  "\\b(?!['\"”’)]? (?:diye|diy\\S+|de(?:di|me|y|n[id]|se)\\S*|der(?:se\\S*)?|m[iu]|gibi|istem\\S+|" +
  "(?:ya da|veya) \\S+m[ae]|" +
  "(?:cumle|ifade|komut|secene|dugme|buton|ayar|ozelli|menu|ekran|metn|yazi|mesaj|kural|adim)\\S*)\\b)";
const ASKED = `${THEN}${REQUEST}${SAID}`;

const ASKS_FOR_SUB_AGENTS = new RegExp(
  [
    // "iki alt ajan başlat", "alt ajanları paralel çalıştır", "alt ajan kullanarak yap"
    `${AGENT}${OBJECT} ${ADVERBS}${START}${ASKED}`,
    `${SUB_AGENT}${OBJECT} ${ADVERBS}${CREATE}${ASKED}`,
    // "işi iki alt ajana böl", "alt ajanlara görev ver", "işi alt ajanlar arasında paylaştır"
    `${AGENT}${RECEIVER} ${ADVERBS}${THINGS}${HAND_OVER}${ASKED}`,
    `${COUNTED}${RECEIVER} ${WORDS}${HAND_OVER}${ASKED}`,
    `${AGENT}${RECEIVER} ${ADVERBS}(?:${TASK})?${GIVE}${ASKED}`,
    `${COUNTED}${RECEIVER} ${WORDS}${TASK}${GIVE}${ASKED}`,
    `(?:${COUNTED}|${AGENT}'?l[ae]r) arasinda ${ADVERBS}${THINGS}${SPLIT}${ASKED}`,
    // "bunu alt ajanlarla yap", "iki alt ajanla logları incele"; "alt ajanla karşılaştır" is unclear
    `${AGENT}${INSTRUMENT} ${ADVERBS}${THINGS}(?!karsilastir)${WORK}${ASKED}`,
    `${COUNTED}${INSTRUMENT} ${WORDS}(?!karsilastir)${WORK}${ASKED}`,
    // "alt ajanlardan yararlan", "bir alt ajandan testleri çalıştırmasını iste"
    `${AGENT}${SOURCE} (?:yararlan|faydalan|yardim (?:al|iste))${ASKED}`,
    `${COUNTED}${SOURCE} ${WORDS}\\S+m[ae]s[iu]n[iu] iste${ASKED}`,
    // "bu işi alt ajan yapsın", "iki alt ajan kaynakları araştırsın"
    `${AGENT}(?:'?l[ae]r)? ${ADVERBS}${WORK}s[iu]n(?:l[ae]r)?${SAID}`,
    `${COUNTED} ${WORDS}(?!calis)${WORK}s[iu]n${SAID}`,
  ].join("|"),
  "u",
);

/** Leave to use sub-agents "if needed" is not a request for them. */
const ONLY_IF_NEEDED =
  /\b(?:gerek(?:irse|iyorsa|tiginde| olursa)|ihtiyac (?:olursa|duyarsan)|lazim olursa|istersen)\b/;
const SENTENCE_END = /(?<=[.!?;…])\s+|\n\s*(?:[-*•]|\d+[.)])\s+|\n\s*\n/;

/** `text` is the person's own words, without quotes, code and pasted examples. */
export function asksForSubAgentsInTurkish(text: string): boolean {
  return fold(text)
    .split(SENTENCE_END)
    .map((sentence) => sentence.replace(/\*+/g, "").replace(/\s+/g, " "))
    .some((sentence) => !ONLY_IF_NEEDED.test(sentence) && ASKS_FOR_SUB_AGENTS.test(sentence));
}
