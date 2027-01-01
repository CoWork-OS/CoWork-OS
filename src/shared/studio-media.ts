/** Only advertise production tools that the connected server actually offers to models. */
export const STUDIO_MEDIA = [
  {
    id: "fal",
    name: "fal.ai",
    abilities: [
      { label: "Image", request: "Generate an image", tools: ["run_model", "submit_job"] },
      { label: "Video", request: "Generate a video", tools: ["submit_job", "run_model"] },
      { label: "Audio", request: "Generate audio", tools: ["run_model", "submit_job"] },
    ],
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    abilities: [
      { label: "Narration", request: "Record narration", tools: ["text_to_speech"] },
      { label: "Sound effects", request: "Create sound effects", tools: ["text_to_sound_effects"] },
      { label: "Transcribe", request: "Transcribe speech", tools: ["speech_to_text"] },
      { label: "Isolate voice", request: "Isolate speech", tools: ["isolate_audio"] },
    ],
  },
] as const;
