/**
 * Voices for OpenAI speech. The Realtime API, the only OpenAI API that speaks after the
 * Speech API models shut down on January 6, 2027, does not accept fable, nova or onyx.
 */
export const OPENAI_SPEECH_VOICES = [
  { id: "marin", name: "Marin", description: "Natural and bright" },
  { id: "cedar", name: "Cedar", description: "Natural and deep" },
  { id: "alloy", name: "Alloy", description: "Neutral and balanced" },
  { id: "ash", name: "Ash", description: "Clear and steady" },
  { id: "ballad", name: "Ballad", description: "Expressive and animated" },
  { id: "coral", name: "Coral", description: "Warm and friendly" },
  { id: "echo", name: "Echo", description: "Warm and conversational" },
  { id: "sage", name: "Sage", description: "Calm and measured" },
  { id: "shimmer", name: "Shimmer", description: "Clear and pleasant" },
  { id: "verse", name: "Verse", description: "Versatile and lively" },
] as const;

export type OpenAISpeechVoice = (typeof OPENAI_SPEECH_VOICES)[number]["id"];

export const DEFAULT_OPENAI_SPEECH_VOICE: OpenAISpeechVoice = "marin";

/** The fastest OpenAI speaks; the Speech rate slider goes further for other providers. */
export const OPENAI_SPEECH_MAX_RATE = 1.5;

/** The closest current voice for each retired one, so a saved choice keeps its character. */
const RETIRED_VOICES: Record<string, OpenAISpeechVoice> = {
  nova: "marin",
  onyx: "cedar",
  fable: "ballad",
};

/** A voice OpenAI accepts: the given one, the replacement for a retired one, or the default. */
export function resolveOpenAISpeechVoice(voice: unknown): OpenAISpeechVoice {
  const current = OPENAI_SPEECH_VOICES.find((entry) => entry.id === voice);
  if (current) return current.id;
  return (
    (typeof voice === "string" && Object.hasOwn(RETIRED_VOICES, voice) && RETIRED_VOICES[voice]) ||
    DEFAULT_OPENAI_SPEECH_VOICE
  );
}
