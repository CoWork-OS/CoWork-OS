/** Only advertise production tools that the connected server actually offers to models. */
export const STUDIO_MEDIA = [
  {
    id: "fal",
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
] as const;
