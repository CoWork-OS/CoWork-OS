/** Only advertise production tools that the connected server actually offers to models. */
export const STUDIO_MEDIA = [
  {
    id: "fal",
    connection: "oauth",
    name: "fal.ai",
    setup: "Sign in with fal to access its generation models.",
    abilities: [
      { label: "Image", request: "Generate an image", tools: ["run_model", "submit_job"] },
      { label: "Video", request: "Generate a video", tools: ["submit_job", "run_model"] },
      { label: "Audio", request: "Generate audio", tools: ["run_model", "submit_job"] },
    ],
  },
  {
    id: "elevenlabs-hosted",
    connection: "oauth",
    name: "ElevenLabs Cloud",
    setup: "Recommended. Sign in through your browser. No API key or local installation required.",
    abilities: [
      { label: "Narration", request: "Record narration", tools: ["creative_generate_speech"] },
      { label: "Transcribe", request: "Transcribe speech", tools: ["creative_transcribe_audio"] },
      { label: "Image", request: "Generate an image", tools: ["creative_generate_image"] },
      { label: "Edit image", request: "Edit an image", tools: ["creative_edit_image"] },
      { label: "Video", request: "Generate a video", tools: ["creative_generate_video"] },
    ],
  },
  {
    id: "elevenlabs",
    connection: "local",
    name: "ElevenLabs (legacy local)",
    setup:
      "Requires uvx and the legacy audio server. Enter your API key in MCP Servers, set a media folder and enable the server.",
    abilities: [
      { label: "Narration", request: "Record narration", tools: ["text_to_speech"] },
      { label: "Sound effects", request: "Create sound effects", tools: ["text_to_sound_effects"] },
      { label: "Transcribe", request: "Transcribe speech", tools: ["speech_to_text"] },
      { label: "Isolate voice", request: "Isolate speech", tools: ["isolate_audio"] },
    ],
  },
  {
    id: "musectl",
    connection: "local",
    name: "Muse via musectl (experimental)",
    setup:
      "Unofficial local server. Requires uvx. Enable it in MCP Servers. Generation is off by default. Signing in lets musectl use your Muse account.",
    abilities: [
      {
        label: "Sign-in status",
        request: "Check Muse sign-in status",
        tools: ["musectl_auth_status"],
      },
      { label: "Credits", request: "Check remaining Muse credits", tools: ["musectl_get_credits"] },
      { label: "Video", request: "Generate a video", tools: ["musectl_generate_video"] },
      { label: "Image", request: "Generate an image", tools: ["musectl_generate_image"] },
      { label: "Speech", request: "Generate speech", tools: ["musectl_voice_tts"] },
    ],
  },
] as const;

// Native API calls don't require a connected MCP server.
export const GEMINI_MEDIA = {
  image: { label: "Image", model: "gemini-nano-banana-3" },
  video: { label: "Video", model: "gemini-omni-1.2-flash" },
  audio: { label: "Speech", model: "gemini-3.8-flash-tts" },
} as const;
export type GeminiMediaKind = keyof typeof GEMINI_MEDIA;
