/**
 * Whether a message corrects what the agent just did. Patterns only, no model call. There are
 * two checks, because a wrong hit does not cost the same everywhere:
 *
 * - `detectsCorrection` is for any message, also the first one. The memory archive
 *   (AgentDaemon.captureToMemory) writes a row for each hit, so a pattern belongs here only when
 *   ordinary requests don't contain it.
 * - `detectsCorrectionAfterAnswer` is for a message typed after the agent answered. It also
 *   takes rules and wishes about the result, such as "The totals should come first", which are
 *   ordinary in a first message. Only skill drafts use it (executor-skill-drafts.ts): there a
 *   wrong hit costs one model request, and that model can still say no.
 *
 * Neither takes a plain change request ("Make it shorter", "Toplamları başa al") or a question.
 * People refine a result that way all the time without anything being wrong, and it says
 * nothing about the next task.
 *
 * Callers decide whose words they pass: a skill draft passes only text the person typed.
 */

const ENGLISH = [
  /\bno(pe)?[,.]?\s+(do it|try|use|make|that['’]?s not|wrong)\b/i,
  /\bthat['’]?s\s+wrong\b/i,
  /\bactually\s+i\s+meant\b/i,
  /\bnot\s+like\s+that\b/i,
  /\binstead\s+of\s+that\b/i,
  /\byou\s+should\s+have\b/i,
  /\bthe\s+correct\s+way\s+is\b/i,
  /\bdon['’]?t\s+do\s+that\b/i,
  /\bstop\b.{0,200}\binstead\b/i,
  /\bwrong\s+approach\b/i,
  /\bi\s+didn['’]?t\s+(mean|ask|want)\b/i,
  /(\bnot|n['’]?t)\s+what\s+i\s+(meant|asked|wanted)\b/i,
];

/**
 * Like every list below, written for `foldTurkish` text: lower case, no dots and accents. Those
 * lists have the English patterns first, then the Turkish ones.
 */
const TURKISH = [
  // "Hayır, öyle değil", "Hayır, yanlış", "Hayır, şunu kullan". The last one needs its comma:
  // "hayır" also means charity, as in "hayır kurumları için bir liste yap".
  /\bhayir[,.!]?\s+(oyle|boyle|bu|o)\s+degil\b/,
  /\bhayir[,.!]?\s+(yanlis|olmamis|olmadi)\b/,
  /\bhayir[,.!]\s+(\S+\s+){1,4}(kullan|kullanin|yap|yapin|yaz|yazin|dene|deneyin)\b/,
  // "Bu yanlış." but not "bu yanlış anlaşılmayı düzelt" or "bu yanlış mı?"
  /\b(bu|o)\s+yanlis\s*([,.!;:]|$)/,
  /\byanlis\s+(yaptin|yapmissin|olmus|oldu|anladin|anlamissin|yazdin|yazmissin)\b(?!\s+mi)/,
  // "Öyle değil, ..." only at the start: later in a sentence it often compares two things
  /^\s*(oyle|boyle)\s+degil\b(?!\s+mi)/,
  // "Bunu istemedim", "Onu kastetmedim", "İstediğim bu değil"
  /\b(bunu|onu|boyle|oyle)\s+(istemedim|istememistim|demedim|kastetmedim)\b/,
  /\b(bunu|onu)\s+demek\s+istemedim\b/,
  /\bistedigim\s+(bu|o|boyle|oyle)\s+degil(di)?\b(?!\s+mi)/,
  // "Şöyle yapmalıydın", "Doğrusu şöyle", "Öyle yapma"
  /\b(yapmaliydin|kullanmaliydin|yazmaliydin)\b/,
  /\bdogrusu\s+(su|soyle)\b/,
  /\b(oyle|boyle)\s+(yapma|yazma|olmaz)\b/,
];

/**
 * Clear corrections, but only as the first sentence of a message. Further in, the same words are
 * often quoted ("Answer Tom: you forgot to attach the file") or about something else.
 */
const CORRECTING_START = [
  /^that('?s| is) (still )?(wrong|incorrect)\b/,
  /^that('?s not| is not| isn'?t) (quite |really )?(right|correct)\b(?! (now|away))/,
  /^you (forgot (to|the)|left out|skipped)\b/,
  /^i (already )?(told|asked) you (not )?to\b/,
  // "Wrong folder." and "Yanlış klasör.", but not "Wrong password error, what is it?"
  /^wrong (\w+ )?(file|folder|place|format|order|language|branch|template|column|version|way|one)\s*([,.!;]|$)/,
  /^yanlis (\w+ )?(dosya|klasor|yer|format|bicim|sira|dil|dal|sablon|sutun|surum)\w{0,2}\s*([,.!;]|$)/,
  /^(bu )?(olmamis|olmadi)\s*([,.!;]|$)/,
  /^(bu|o) dogru degil\s*([,.!;]|$)/,
  // "Testleri çalıştırmayı unuttun."
  /m[ae]yi unut(tun|mussun)(uz)?\s*([,.!;]|$)/,
];

/** After an answer: something is wrong with the result, or it isn't what the person asked for. */
const FINDS_FAULT = [
  // "The dates are wrong", "It's too long", "This is not quite right", "Not like this"
  /(?<!what)('s|'re| is| are| was| were| looks?| seems?| feels?| sounds?) (still |also |all |just |a bit |way |far |much ){0,2}(wrong|incorrect|missing|too (?!good)\w+)\b/,
  /(\bnot|n'?t) (quite |really |exactly )?(right|correct|good enough|how (i|we)|what (i|we)|the way (i|we)|like (this|that))\b(?! (now|away))/,
  /^not (quite|exactly|enough)\b/,
  /^(still |way |far |a bit |much )?too (?!good|bad)\w+/,
  /^wrong\b|('s|\b(is|has|have|in|into|to|at|on|with|used?|uses)) the wrong\b/,
  // "This isn't the format we use", "Bu bizim formatımız değil"
  /^(this|that|it)('s| is) ?(not|n'?t) (the|our|my) \w+|^(this|that|it) isn'?t (the|our|my) \w+|^(bu|o) .*\bdegil\s*[,.!]?$/,
  /\b(don'?t|doesn'?t|do not|does not) (add up|work|match|exist|open|make sense)\b|(?<!\b(i|we) )\bstill (has|have|says?|shows?|uses?)\b/,
  // "You used the old template", but not "Send me the file you used" or "You made a nice chart"
  /\byou (forgot|missed|skipped|ignored|overlooked|left out|didn'?t|did not|haven'?t|still)\b/,
  /^(?!.*\b(nice|great|good|perfect|thanks)\b(?!.*\bbut\b))(.*[,;:] )?you('ve| have)? (only |just |also )?(?!(need|asked|mentioned|suggested|recommended|helped|saved|nailed|fixed|solved)\b)(\w+ed|put|wrote|written|made|kept|took|gave)\b/,
  /(?<!(exactly|just) what )\bi (already |just |had |clearly )?(said|told you|asked (for|you)|wanted|meant|expected|was expecting)\b(?! to (ask|know|say|thank))/,

  // "Tarih formatı yanlış, ...", "Tablo eksik.", but not "Yanlış yazılmış kelimeleri düzelt"
  /\b(yanlis|hatali|eksik|bozuk|olmamis|olmuyor|dogru degil)\s*([,.!;:]|$)/,
  /^olmadi\b/,
  /^yanlis \w+( \w+)?\s*[,.!;:]|\byanlis\b.*[dt][iu]n(iz)?\s*([,.!;:]|$)/,
  // "Çok uzun olmuş", but not "Çok güzel olmuş"
  /\b(cok|fazla|asiri|biraz) (?!guzel|iyi|hos|net|basarili|daha|dogru)\w+ (olmus|oldu|kalmis|gorunuyor|duruyor)\b/,
  /^(cok|fazla|asiri) (?!guzel|iyi|hos|net|basarili|dogru|tesekkur|sag)\w+\s*([,.!;:]|$)/,
  // "Eski şablonu kullanmışsın", "Güzel ama testleri çalıştırmadın", but not "Güzel yazmışsın"
  /^(?!.*\b(guzel|iyi|harika|super|mukemmel)\b(?!.*\b(ama|fakat)\b)).*(m[iu]ss[iu]n|m[ae]din|\bunuttun|\batladin)(iz|uz)?\b/,
  /\b(boyle|oyle|bu sekilde|gibi) (degil|olmaz|olmamali)\b|\b(calis|tut|acil|anlasil)m[iu]yor\b/,
  /\b(istemis|demis|soylemis|kastetmis)ti[mk]\b|\bbekliyordu[mk]\b/,
];

/** After an answer: what holds for the next results too, or always. */
const GIVES_RULE = [
  /\b(from now on|from here on|going forward|for future \w+)\b|^(next time|in (the )?future)\b(?! (i|we)('ll| will)\b)/,
  /(?<!maybe |see you |until |till )\b(next time|in (the )?future)[.!]*$/,
  /(^|[,;:] )(please )?(always|never)\b(?! mind)/,
  // "When I ask for a summary I mean half a page", "Özet dediğimde yarım sayfa anla"
  /^when(ever)? (i|we) (ask|say|want)\b|\b(deyince|dedigimde|istedigimde)\b/,
  // "In my reports the totals always come first", "I want the sources in every report"
  /\b(my|our|the|these|all|every|each)\b.*\b(always|never)\b|\b(every|each) time\b|\bi (want|need)\b.*\b(in|on|for) (every|each|all)\b/,
  /\b(i|we) (always|never|usually|normally|only|don'?t|do not) (use|put|write|add|include|show|start|keep|call|format|translate)\b/,

  /\b(bir ?dahaki(ne| sefer\w*)|(gelecek|sonraki) sefer\w*|bundan (sonra|boyle))\b/,
  /\b(her zaman|her seferinde|hep|daima|asla|hicbir zaman)\b|^bizde\b|\bher \w+d[ae]\b.*\b(istiyor|olsun|olmali)/,
  // "Ünlem kullanmıyoruz", "Başlıklar büyük harfle yazılmaz", "Biz böyle yazarız"
  /\b(kullan|yaz|koy|yap|ekle|cevir)\w{0,3}(m[iu]yor[uz]z|m[ae]z|m[ae]yiz)\b|\b(kullanir|yazar|koyar)iz\b/,
];

/** After an answer: how the result should be, or what doesn't belong in it. */
const DESCRIBES_RESULT = [
  // "The dates should be like ...", "It must live in src/lib", but not "I should go now"
  /(?<!\b(i|we)) ((should|must)('ve|n'?t| not)?|(needs?|has|have) to)( always| never| only| also)? (be|been|look|come|go|have|start|end|use|say|read|stay|live|follow|include|contain|show|match)\b(?! (able|ready|done|sent|fine|ok|okay|enough|possible))/,
  /(?<!\b(i|we)) (is|are|was|were) (only |just )?(supposed|meant) (to|for)\b/,
  /(?<!\b(let's|i|we|you|to|and|then|can|could|will|please)) (goes|go|comes?|belongs?|lives?) (always |only )?(in|into|at|under|above|below|before|after|first|last|between|inside|on (the|top))\b/,
  /\b(i|we)('d| would)? (prefer|rather)\b(?! not)/,
  /^stop \w+ing\b|^(don'?t|do not) (?!worry|bother|forget|send|do |start|stop|wait|need|know|think|care|mind|delete|save|share|publish|tell|touch)\w+(?!.*\byet\b)/,

  // "Toplamlar başta olmalı", "... olması lazım", "... olacaktı"
  /\w{2}m[ae]li(ydi|sin|siniz|lar|ler)?\s*([,.!;:]|$| (ve|ama|cunku)\b)/,
  /\w{2}m[ae](si|n|niz) (gerek(?!en)\w*|lazim|sart)\b|\b(ol|gel|dur|basla|yaz)\w{0,3}[ae]c[ae]kti\b/,
  /(?<!\b(kolay|hayirli|gecmis|afiyet|sag|ugurlu)) (olsun|olmasin|gelsin|dursun|baslasin|bitsin|gorunsun|yazsin)\b/,
  /\b(basta|sonda|once|ustte|altta|sagda|solda) (olur|gelir|durur)\b|\btercih eder(im|iz)\b/,
  /\b(kullan|koy|yaz|yap|ekle|cevir|tekrarla|karistir|uydur|basla|bitir)m[ae](yin)?( lutfen)?\s*([,.!;:]|$)/,
];

/** "No" or "but" at the start, in both languages. "Hayır kurumları" are charities. */
const OBJECTION =
  /^(no(pe)?\s*[,.!:;–—-]+|no(pe)? (?=(please|the|it|they|this|that|i|we|put|write|keep|move|show|only|just|not|don'?t)\b)|hayir\b(?! (kurum|is|dua|icin|dernek|vakf))|yok\s*[,.!]|(but|ama|fakat|yalniz)\b)[\s,.!:;–—-]*/;

/** What follows when nothing is wrong: "No, that's all", "No, not yet", "Thanks, but no need". */
const SETTLES = [
  /^(thank|thx|nothing|none|no\b|never ?mind|later|maybe|sorry|now\b|let's|all good|looks)/,
  // An answer to the agent's question: "No, both", "Hayır, ikincisi iyi"
  /^(both|either|neither|the (first|second|third|last|other)( one| option)? (is|was|looks|works|will)|ikisi|(ilki|ikincisi|digeri)\b)/,
  /^not (yet|now|today|really|necessary|needed|right now|at the moment|for now|this time)\b/,
  /^(that|this|it|everything|all)('?s| is| are| was| looks) (all|it|fine|good|ok|okay|great|perfect|enough|right|correct|done|everything|not (necessary|needed))\b/,
  /^(i'?m|i am|i'?ll|i will|i can|i have|i don'?t (think|need|know)|we'?re|we are|we'?ll|you (can|don'?t))\b/,
  /^((just|please) )?(go ahead|carry on|continue|proceed|send|cancel|skip|stop|wait|leave|forget|save|don'?t (worry|bother|send)|keep (it|this|them|everything)( as| like|[.!]*$))/,

  /^(tesekkur|sag ?ol|eyvallah|gerek|lazim degil|bu kadar|hepsi|simdi|henuz|daha degil|sonra|yarin|tamam|iyi|guzel|harika|super|yeter|sorun|devam|gonder|bekle|dur\b|iptal|bos ?ver|kalsin|istemiyorum|istemem|yok|baska|su an|zaten|ben\b)/,
  /^((boyle|oyle) (kalsin|iyi|guzel|tamam|devam)|(bunu|onu|gerisini) ben)\b/,
];

/** Also without a question mark: "should I send it", "tell me if something is wrong", "bu yanlış mı". */
const QUESTION =
  /\?["')]*$|^(what(?! (i|we)\b)|which|who|why|(where|when|how) (is|are|was|do|does|did|can|could|would|should|shall|will|much|many|long|often|about)|neden|niye|nasil|hangi|nerede|kim|ne)\b|^(is|are|do|does|did|can|could|would|should|shall|will|has|have) (it|this|that|these|those|there|the|you|we|i|they|my|our|your|any\w*)\b|^(tell me|let me know|check|find out|explain|see) .*\b(if|whether|what|why|which|how)\b|\bm[iu](y[iu][mz]|s[iu]n([iu]z)?|yd[iu]\w*)?\s*[,.!]?$/;

/** Answers a question or asks for other work, so how that should be is part of the request. */
const GOES_ON =
  /^(yes|yeah|yep|evet|olur|now|next(?! time)|then|simdi|sonra)\b|^(write|create|make|draft|prepare|build|generate|give) (me )?(an?|another|one more|two|three)\b|\bbir\b.*\b(yaz|hazirla|olustur|yap|cikar|ekle)\s*[,.!]?$/;

/** Words before the point: "Thanks, ...", "Close, but ...", "Tamam, ...". */
const LEAD_IN =
  /^((ok|okay|hm+|um+|oh|ah|well|sorry|hey|hi|thanks|thank you|great|good|nice|perfect|close|almost|better|and|also|please|tamam|peki|tesekkurler|sagol|pardon|ve|ayrica|bir de|lutfen)\b[\s,.!:;–—-]*)+/;

/** A longer message is mostly pasted text. What the person says about the result comes first. */
const OPENING_LENGTH = 600;

/**
 * "HAYIR", "Hayır" and "hayir" all become "hayir". Many people type Turkish without its own
 * letters, and `\b` and the `i` flag only understand a-z. English only becomes lower case.
 */
function foldTurkish(text: string): string {
  return text
    .toLocaleLowerCase("tr")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/’/g, "'");
}

/** The sentences a message opens with, folded and without their lead-in. */
function openingSentences(text: string): string[] {
  return foldTurkish(text.trimStart().slice(0, OPENING_LENGTH))
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(/\s+/g, " ").trim().replace(LEAD_IN, ""))
    .filter(Boolean);
}

const matches = (patterns: RegExp[], text: string): boolean =>
  patterns.some((pattern) => pattern.test(text));

/** True when `text` reads as a correction of the agent's last work, wherever it is written. */
export function detectsCorrection(text: string): boolean {
  if (matches(ENGLISH, text) || matches(TURKISH, foldTurkish(text))) return true;
  const [first = ""] = openingSentences(text);
  return !QUESTION.test(first) && matches(CORRECTING_START, withoutObjection(first));
}

/** The wider check, for a message the person typed after the agent answered. */
export function detectsCorrectionAfterAnswer(text: string): boolean {
  if (detectsCorrection(text)) return true;
  const sentences = openingSentences(text);
  if (objects(sentences)) return true;
  const patterns = [...FINDS_FAULT, ...GIVES_RULE];
  if (!GOES_ON.test(sentences[0] ?? "")) patterns.push(...DESCRIBES_RESULT);
  return sentences.some((sentence) => !QUESTION.test(sentence) && matches(patterns, sentence));
}

/** "No, two columns" or "Nice, but in blue": an objection with something to change after it. */
function objects([first = "", second = ""]: string[]): boolean {
  if (!OBJECTION.test(first)) return false;
  const rest = withoutObjection(first) || second;
  return rest !== "" && !QUESTION.test(rest) && !matches(SETTLES, rest);
}

const withoutObjection = (sentence: string): string =>
  sentence.replace(OBJECTION, "").replace(LEAD_IN, "");
