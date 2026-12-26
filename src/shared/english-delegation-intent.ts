/**
 * Whether an English sentence asks for sub-agents in everyday words: "start two sub-agents",
 * "split this between sub-agents", "check the frames with two sub-agents". Requests with "use",
 * "spawn", "have" and the like are also recognized in delegation-intent.ts, for any agent.
 *
 * Sub-agents are a feature people ask about and work on ("fix the bug where we start two
 * sub-agents", "create a sub-agent class"). So a request must begin where an instruction can
 * begin, and the word after "sub-agent" must not make it part of another noun.
 *
 * Every repetition below is bounded, which keeps matching fast on long text.
 */

const SUB_AGENT = "(?:sub[ -]?|child[ -])agents?";

const NUMBER =
  "(?:[1-9]\\d*|one|two|three|four|five|six|seven|eight|nine|ten|twelve|several|multiple|many|some|" +
  "another|more|extra|additional|a few|a couple(?: of)?|a pair of|a handful of|a bunch of)";
const KIND = "(?:new|separate|different|parallel|independent|dedicated|speciali[sz]ed)";
/** "Two research sub-agents", but not "two tests for sub-agents" or "a button launching sub-agents". */
const ADJECTIVE =
  "(?!(?:to|for|of|about|with|from|into|in|on|per|by|as|and|or|than|between|covering)\\b|\\S*ing\\b)[\\p{L}-]+ ";
const COUNTED = `(?:${NUMBER} ){1,3}(?:${ADJECTIVE}){0,2}${SUB_AGENT}\\b`;
const ANY = `(?:${COUNTED}|(?:an?|the|your) (?:${ADJECTIVE}){0,2}${SUB_AGENT}\\b|(?:${KIND} ){0,2}${SUB_AGENT}\\b)`;

/** What may follow the agents. Anything else makes them part of a noun: "a sub-agent panel". */
const FOLLOW =
  "(?=$| ?[.,;!?)…]| ?[—–]| [-(]| (?:to|for|that|who|which|and|or|but|so|with|without|in|on|at|from|per|by|as|using|" +
  "via|if|while|when|until|before|after|because|instead|each|every|one|both|then|now|right|please|" +
  "again|together|simultaneously|concurrently|immediately|first|here|named|called|working|running)\\b)";
const COUNTED_AT_WORK = `${COUNTED}(?:${FOLLOW}|(?= \\p{L}+ing\\b))`;

const START =
  "(?:start(?: up| with| off with)?|launch|create|run|kick off|fire up|spin up|set up|bring in|bring up|" +
  "deploy|dispatch|get|use|spawn)";

/** A few words of an object. These words mean the agents are the topic, not the workers. */
const WORD =
  "(?!(?:how|why|what|where|when|which|that|whether|wrong|bugs?|problems?|issues?|crash(?:es)?|errors?|" +
  "trouble|differences?|buttons?|panels?|sidebar|screens?|pages?|menus?|dialogs?|tabs?|views?|layout|" +
  "ui|icons?|colou?rs?|budgets?|tokens?|limits?|settings?|prompts?)\\b)\\S+ ";
const THIS = "(?:this|that|it|these|those|them|everything|all of (?:this|it|them))";
const WORK = `(?:${THIS}(?: \\S+)?|(?:the|this|my|our) (?:\\S+ )?(?:work|jobs?|tasks?|rest|research|checks?|review))`;

const DO =
  "(?:do|handle|check|render|research|review|investigate|analy[sz]e|work (?:on|through)|tackle|process|" +
  "read|scan|search|audit|inspect|look (?:into|at|through)|go through|verify|solve|finish|complete|gather|collect|" +
  "find|draft|explore|speed up|generate|convert)";
/**
 * What an agent is asked to do. Any other verb after "two sub-agents should" or "I want sub-agents
 * to" may as well say how the feature behaves: "to use less memory", "should share a color".
 */
const DOES = `(?:${DO}|compare|test|build|fix|help(?: with)?)\\b`;
const DO_THIS = `(?:${DO}|run|fix|build|write|create|make|test|implement|get) ${THIS}(?: (?:all|both|done|faster))?`;
const MEANS = "(?:with|using|via|through|with the help of)";

const REQUESTS = [
  // "start two sub-agents", "kick off a few sub-agents to check it"
  `${START} (?:me )?(?:(?:at least|at most|up to|exactly|just|only) )?(?:${ANY}${FOLLOW}|${COUNTED_AT_WORK})`,
  // "let two sub-agents check the frames"
  `(?:have|let) ${COUNTED} ${DOES}`,
  // "split this between two sub-agents", "hand the review to a sub-agent"
  `(?:split|divide|distribute|spread|share) (?:${WORD}){1,8}(?:between|among|amongst|across|over) ${ANY}${FOLLOW}`,
  `(?:hand|give|assign|pass|leave) ${WORK} (?:(?:off|over|out) )?to ${ANY}${FOLLOW}`,
  // "do this with sub-agents", "check the frames with two sub-agents", "… in parallel with sub-agents"
  `${DO_THIS} (?:in parallel )?${MEANS} ${ANY}${FOLLOW}`,
  `${DO} (?:${WORD}){1,10}(?:${MEANS} ${COUNTED_AT_WORK}|using ${ANY}${FOLLOW})`,
  `(?:research|review|investigate|analy[sz]e|audit|explore|render|tackle|speed up) (?:${WORD}){1,10}with ${SUB_AGENT}${FOLLOW}`,
  `(?:${DO}|run) (?:${WORD}){1,10}in parallel,? ${MEANS} ${ANY}${FOLLOW}`,
  `(?:work )?(?:in parallel )?(?:with|using) ${COUNTED},`,
  `work in parallel ${MEANS} ${ANY}${FOLLOW}`,
  // "two sub-agents should check the frames", "I want two sub-agents on this"
  `${COUNTED} (?:should|must) ${DOES}`,
  `(?:i(?: would|['’]d) like|i (?:want|need)|we need) (?:${COUNTED_AT_WORK}|${SUB_AGENT}${FOLLOW})(?! to (?!${DOES}))`,
].join("|");

/** "Please", "ok, now", "can you", "I'd like you to" and other ways into a request. */
const LEAD =
  "(?:(?:please|ok(?:ay)?|now|then|next|first|also|so|and|but|instead|just|yes|hey|hi|finally|afterwards),? ){0,4}" +
  "(?:(?:(?:can|could|would|will) you|i (?:want|need) (?:you )?to|i(?: would|['’]d) like (?:you )?to|" +
  "you (?:should|must|can|could)|let['’]?s|go ahead and|try to|make sure to) )?(?:(?:please|also|just|now|first|then) ){0,2}";
const LEAD_ONLY = new RegExp(`^${LEAD}`, "iu");
const REQUEST = new RegExp(`^${LEAD}(?:${REQUESTS})`, "iu");

/** Where an instruction can begin inside a sentence. */
const CLAUSE =
  /, | (?:and|but|so) |(?<!\b(?:should|will|would|must|can|could|may|we|they|i|it)) then /giu;
/** The clause before says that what follows is described or asked about, not requested. */
const DESCRIBES =
  /\b(?:how|why|whether|where)\b|(?<=\S )(?:when|if|after|whenever|every time) (?:i|we|you|it|they|users?|someone|people|the)\b/iu;
/** "Add a script to save, launch a sub-agent and report" lists what the script does. */
const LISTS_WHAT_IT_DOES =
  /\b(?:add|write|create|build|make|implement|design) (?:an?|the) (?:[\w-]+ ){1,4}(?:to|that|which) /iu;
/** Joined by a bare "and", the verb also belongs to "a script to build and …" or "it should …". */
const SHARES_ITS_VERB =
  /\b(?:that(?!$)|which|what|when|if|lets?|should|must|will|would|can|could|we|they|users?|to (?!(?:the|an?|my|our|this|that|me|it)\b))/iu;

const ONLY_IF_NEEDED =
  /\b(?:(?:if|when|where|as) (?:it['’]s |it is )?(?:needed|necessary|required|useful|helpful|possible|appropriate)|if (?:you (?:need|want|like|think|must|have)|it helps)|feel free)\b/iu;
const NOT_WHAT_HAPPENS =
  /\bbut (?:only|nothing|none|one|it|they|the app)\b|agents?,? and (?:nothing|none|only one|the (?:app|ui|window|screen|sidebar)|(?:it|one|both) (?:crash|freeze|hang|stop|fail|disappear|never|does|is))/iu;
/** "Open a task, start two sub-agents and watch the sidebar" tells how to see a bug. */
const STEPS_IN_THE_APP =
  /^(?:re)?(?:open|start|launch|click|go to|create) (?:an?|any|the|cowork(?: os)?) ?(?:new |running |second )?(?:tasks?|app|sessions?|chat|sidebar|settings|window)?(?:$|,| and\b| then\b)/iu;
const REPRODUCTION_STEPS = /\b(?:to reproduce|repro(?:duction)? steps)\b/iu;

/** Sentences, list items and paragraphs, and a new line that starts with a capital letter. */
const SENTENCE_END = /(?<=[.!?;…])\s+|\n\s*(?:[-*•]|\d{1,3}[.)])\s+|\n\s*\n|\n(?=[ \t]*\p{Lu})/u;

function asksInSentence(sentence: string): boolean {
  if (ONLY_IF_NEEDED.test(sentence) || NOT_WHAT_HAPPENS.test(sentence)) return false;
  if (REQUEST.test(sentence)) return true;
  for (const clause of sentence.matchAll(CLAUSE)) {
    const after = sentence.slice(clause.index + clause[0].length);
    if (!REQUEST.test(after)) continue;
    const before = sentence.slice(0, clause.index).replace(LEAD_ONLY, "");
    if (DESCRIBES.test(before) || STEPS_IN_THE_APP.test(before)) continue;
    if (/^ (?:and|so) $/i.test(clause[0]) && SHARES_ITS_VERB.test(before)) continue;
    if (clause[0] === ", " && !/^(?:and )?then /i.test(after) && LISTS_WHAT_IT_DOES.test(before)) {
      continue;
    }
    return true;
  }
  return false;
}

/** `text` is the person's own words, without quotes, code, refusals and questions. */
export function asksForSubAgentsInEnglish(text: string): boolean {
  if (!/agent/i.test(text) || REPRODUCTION_STEPS.test(text)) return false;
  return text
    .split(SENTENCE_END)
    .map((sentence) =>
      sentence
        .replace(/\*+/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^(?:[-•]|\d{1,3}[.)]) /, ""),
    )
    .some(asksInSentence);
}
