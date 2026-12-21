/**
 * Tests for VoiceService
 *
 * Tests the main process voice service that handles TTS/STT API calls.
 * Audio playback is handled by the renderer process.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { VoiceService, getVoiceService, resetVoiceService } from "../VoiceService";
import { DEFAULT_VOICE_SETTINGS } from "../../../shared/types";
import { FakeSocket } from "../../live-session/adapters/__tests__/fakes";
import { pcm16ToWav } from "../../live-session/adapters/shared";

// Mock fetch for API calls
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Mock Blob class for Node.js environment
class MockBlob {
  parts: Any[];
  type: string;
  size: number;
  constructor(parts: Any[], options?: { type?: string }) {
    this.parts = parts;
    this.type = options?.type || "";
    this.size = parts.reduce(
      (acc: number, part: Any) => acc + (part.byteLength || part.length || 0),
      0,
    );
  }
}
// @ts-expect-error Mock Blob
global.Blob = MockBlob;

// Mock FormData for Node.js environment
class MockFormData {
  private data = new Map<string, Any>();
  append(key: string, value: Any, _filename?: string) {
    this.data.set(key, value);
  }
  get(key: string) {
    return this.data.get(key);
  }
}
// @ts-expect-error Mock FormData
global.FormData = MockFormData;

/** OpenAI's speech connection: answers each request with two samples, or with an error. */
const speechSockets: FakeSocket[] = [];
let speechError: string | undefined;
function createSpeechSocket(url: string, headers: Record<string, string>): FakeSocket {
  const socket = new FakeSocket(url, headers);
  speechSockets.push(socket);
  const send = socket.send.bind(socket);
  socket.send = (data) => {
    send(data);
    const { type, response } = JSON.parse(data);
    if (speechError) return socket.receive({ type: "error", error: { message: speechError } });
    if (type === "session.update") return socket.receive({ type: "session.updated" });
    socket.receive({ type: "response.output_audio.delta", delta: "AQACAA==" });
    socket.receive({
      type: "response.output_audio_transcript.done",
      transcript: response.input[0].content[0].text,
    });
    socket.receive({ type: "response.done", response: { status: "completed" } });
  };
  queueMicrotask(() => socket.open());
  return socket;
}

beforeEach(() => {
  speechSockets.length = 0;
  speechError = undefined;
});

describe("VoiceService", () => {
  let service: VoiceService;

  beforeEach(() => {
    vi.clearAllMocks();
    resetVoiceService();
    service = new VoiceService({ createSpeechSocket });
  });

  afterEach(() => {
    service.dispose();
  });

  describe("constructor", () => {
    it("should create with default settings", () => {
      expect(service.getSettings()).toEqual(DEFAULT_VOICE_SETTINGS);
    });

    it("should create with custom settings", () => {
      const customService = new VoiceService({
        settings: {
          enabled: true,
          volume: 50,
        },
      });
      const settings = customService.getSettings();
      expect(settings.enabled).toBe(true);
      expect(settings.volume).toBe(50);
      customService.dispose();
    });

    it("should register onStateChange callback", () => {
      const callback = vi.fn();
      const serviceWithCallback = new VoiceService({ onStateChange: callback });

      // Trigger a state change
      serviceWithCallback.updateSettings({ enabled: true });

      expect(callback).toHaveBeenCalled();
      serviceWithCallback.dispose();
    });
  });

  describe("initialize", () => {
    it("should initialize without error", async () => {
      await expect(service.initialize()).resolves.not.toThrow();
    });

    it("should set isActive based on enabled setting", async () => {
      service.updateSettings({ enabled: true });
      await service.initialize();
      expect(service.getState().isActive).toBe(true);
    });

    it("should not be active when disabled", async () => {
      service.updateSettings({ enabled: false });
      await service.initialize();
      expect(service.getState().isActive).toBe(false);
    });
  });

  describe("updateSettings", () => {
    it("should update settings", () => {
      service.updateSettings({ volume: 75 });
      expect(service.getSettings().volume).toBe(75);
    });

    it("should emit settingsChange event", () => {
      const handler = vi.fn();
      service.on("settingsChange", handler);
      service.updateSettings({ speechRate: 1.5 });
      expect(handler).toHaveBeenCalledWith(expect.objectContaining({ speechRate: 1.5 }));
    });

    it("should update isActive when enabled changes", () => {
      service.updateSettings({ enabled: true });
      expect(service.getState().isActive).toBe(true);

      service.updateSettings({ enabled: false });
      expect(service.getState().isActive).toBe(false);
    });
  });

  describe("getState", () => {
    it("should return current state", () => {
      const state = service.getState();
      expect(state).toHaveProperty("isActive");
      expect(state).toHaveProperty("isListening");
      expect(state).toHaveProperty("isSpeaking");
      expect(state).toHaveProperty("isProcessing");
      expect(state).toHaveProperty("audioLevel");
    });

    it("should return a copy of the state", () => {
      const state1 = service.getState();
      const state2 = service.getState();
      expect(state1).not.toBe(state2);
      expect(state1).toEqual(state2);
    });
  });

  describe("speak", () => {
    it("should return null when disabled", async () => {
      service.updateSettings({ enabled: false });
      const result = await service.speak("Hello");
      expect(result).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("should return null for empty text", async () => {
      service.updateSettings({ enabled: true });
      const result = await service.speak("");
      expect(result).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("should return null for whitespace text", async () => {
      service.updateSettings({ enabled: true });
      const result = await service.speak("   ");
      expect(result).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("should call ElevenLabs API and return Buffer when provider is elevenlabs", async () => {
      const mockAudioData = new ArrayBuffer(1000);
      mockFetch.mockResolvedValueOnce({
        ok: true,
        arrayBuffer: vi.fn().mockResolvedValue(mockAudioData),
      });

      service.updateSettings({
        enabled: true,
        ttsProvider: "elevenlabs",
        elevenLabsApiKey: "test-api-key",
      });

      const result = await service.speak("Hello");

      expect(result).toBeInstanceOf(Buffer);
      expect(result?.length).toBe(1000);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("api.elevenlabs.io"),
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "xi-api-key": "test-api-key",
          }),
        }),
      );
    });

    it("should throw when ElevenLabs API key is missing", async () => {
      service.updateSettings({
        enabled: true,
        ttsProvider: "elevenlabs",
        elevenLabsApiKey: undefined,
      });

      await expect(service.speak("Hello")).rejects.toThrow("ElevenLabs API key not configured");
    });

    it("should speak through OpenAI's Realtime API when provider is openai", async () => {
      service.updateSettings({
        enabled: true,
        ttsProvider: "openai",
        openaiApiKey: "test-openai-key",
        openaiVoice: "cedar",
        speechRate: 1.3,
      });

      const result = await service.speak("Hello");

      expect(result).toEqual(pcm16ToWav(Buffer.from([1, 0, 2, 0]), 24000));
      expect(mockFetch).not.toHaveBeenCalled();
      expect(speechSockets[0].headers.Authorization).toBe("Bearer test-openai-key");
      expect(speechSockets[0].ofType("session.update")[0]).toMatchObject({
        session: { audio: { output: { voice: "cedar", speed: 1.3 } } },
      });
    });

    it("should dispatch local TTS to the system voice runtime", async () => {
      const synthesize = vi.fn().mockResolvedValue(Buffer.from("system wav"));
      const systemService = new VoiceService({
        settings: { enabled: true, ttsProvider: "local" },
        systemVoiceRuntime: {
          getCapabilities: () => ({
            systemTts: { available: true, adapter: "macos-say" },
            systemStt: { available: false, adapter: null, reason: "Unavailable" },
          }),
          synthesize,
          transcribe: vi.fn(),
          stop: vi.fn(),
        },
      });

      const result = await systemService.speak("Hello");

      expect(synthesize).toHaveBeenCalledWith("Hello", {
        language: "en-US",
        speechRate: 1,
      });
      expect(result).toEqual(Buffer.from("system wav"));
      systemService.dispose();
    });

    it("should emit speakingStart event", async () => {
      const startHandler = vi.fn();
      service.on("speakingStart", startHandler);

      service.updateSettings({
        enabled: true,
        ttsProvider: "openai",
        openaiApiKey: "test-key",
      });

      await service.speak("Hello");

      expect(startHandler).toHaveBeenCalledWith("Hello");
    });
  });

  describe("finishSpeaking", () => {
    it("should update state and emit speakingEnd", () => {
      const endHandler = vi.fn();
      service.on("speakingEnd", endHandler);

      service.finishSpeaking();

      expect(service.getState().isSpeaking).toBe(false);
      expect(endHandler).toHaveBeenCalled();
    });
  });

  describe("stopSpeaking", () => {
    it("should update state", () => {
      service.stopSpeaking();
      expect(service.getState().isSpeaking).toBe(false);
    });

    it("should emit speakingEnd event", () => {
      const handler = vi.fn();
      service.on("speakingEnd", handler);
      service.stopSpeaking();
      expect(handler).toHaveBeenCalled();
    });
  });

  describe("transcribe", () => {
    it("should throw when disabled", async () => {
      service.updateSettings({ enabled: false });
      const audioBuffer = Buffer.from("test audio data");

      await expect(service.transcribe(audioBuffer)).rejects.toThrow("Voice mode is disabled");
    });

    it("should call OpenAI's transcription API when provider is openai", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ text: "Hello world" }),
      });

      service.updateSettings({
        enabled: true,
        sttProvider: "openai",
        openaiApiKey: "test-key",
        language: "en-US",
      });

      const audioBuffer = Buffer.from("test audio data");
      const result = await service.transcribe(audioBuffer);

      expect(result).toBe("Hello world");
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("transcriptions"),
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            Authorization: "Bearer test-key",
          }),
        }),
      );
    });

    it("sends gpt-transcribe the language and the file's real type", async () => {
      const bodies: Any[] = [];
      mockFetch.mockImplementation(async (_url: string, init: Any) => {
        bodies.push(init.body);
        return { ok: true, json: vi.fn().mockResolvedValue({ text: "Hi" }) };
      });
      service.updateSettings({
        enabled: true,
        sttProvider: "openai",
        openaiApiKey: "test-key",
        language: "pt-BR",
      });

      await service.transcribe(Buffer.from("audio from the microphone"));
      expect(bodies[0].get("model")).toBe("gpt-transcribe");
      expect(bodies[0].get("languages[]")).toBe("pt");
      expect(bodies[0].get("language")).toBeUndefined();
      expect(bodies[0].get("file").type).toBe("audio/webm");

      await service.transcribe(pcm16ToWav(Buffer.alloc(4), 16000));
      expect(bodies[1].get("file").type).toBe("audio/wav");
      mockFetch.mockReset();
    });

    it("sends the vocabulary as the transcription hint, and no hint without one", async () => {
      const bodies: Any[] = [];
      mockFetch.mockImplementation(async (_url: string, init: Any) => {
        bodies.push(init.body);
        return { ok: true, json: vi.fn().mockResolvedValue({ text: "Hi" }) };
      });
      service.updateSettings({
        enabled: true,
        sttProvider: "openai",
        openaiApiKey: "test-key",
        language: "en-US",
        vocabulary: ["Priya Raman", "CoWork OS"],
      });
      await service.transcribe(Buffer.from("audio"));
      expect(bodies[0].get("prompt")).toBe("Priya Raman, CoWork OS.");

      service.updateSettings({ vocabulary: [] });
      await service.transcribe(Buffer.from("audio"));
      expect(bodies[1].get("prompt")).toBeUndefined();
      mockFetch.mockReset();
    });

    it("should dispatch local STT when the system runtime reports support", async () => {
      const transcribe = vi.fn().mockResolvedValue("System transcript");
      const systemService = new VoiceService({
        settings: { enabled: true, sttProvider: "local" },
        systemVoiceRuntime: {
          getCapabilities: () => ({
            systemTts: { available: true, adapter: "macos-say" },
            systemStt: { available: true, adapter: "macos-say" },
          }),
          synthesize: vi.fn(),
          transcribe,
          stop: vi.fn(),
        },
      });

      const audioBuffer = Buffer.from("test audio data");
      const result = await systemService.transcribe(audioBuffer);

      expect(transcribe).toHaveBeenCalledWith(audioBuffer, { language: "en-US" });
      expect(result).toBe("System transcript");
      systemService.dispose();
    });

    it("should emit transcript event on success", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ text: "Test transcript" }),
      });

      const transcriptHandler = vi.fn();
      service.on("transcript", transcriptHandler);

      service.updateSettings({
        enabled: true,
        sttProvider: "openai",
        openaiApiKey: "test-key",
        language: "en-US",
      });

      const audioBuffer = Buffer.from("test audio data");
      await service.transcribe(audioBuffer);

      expect(transcriptHandler).toHaveBeenCalledWith("Test transcript");
    });
  });

  describe("getElevenLabsVoices", () => {
    it("should fetch voices from ElevenLabs API", async () => {
      const mockVoices = [
        { voice_id: "voice-1", name: "Voice 1" },
        { voice_id: "voice-2", name: "Voice 2" },
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ voices: mockVoices }),
      });

      service.updateSettings({ elevenLabsApiKey: "test-key" });
      const voices = await service.getElevenLabsVoices();

      expect(voices).toEqual(mockVoices);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("elevenlabs.io/v1/voices"),
        expect.objectContaining({
          headers: expect.objectContaining({
            "xi-api-key": "test-key",
          }),
        }),
      );
    });

    it("should throw when API key is missing", async () => {
      service.updateSettings({ elevenLabsApiKey: undefined });
      await expect(service.getElevenLabsVoices()).rejects.toThrow(
        "ElevenLabs API key not configured",
      );
    });
  });

  describe("testElevenLabsConnection", () => {
    it("should return success when voices are fetched", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ voices: [{ voice_id: "1" }, { voice_id: "2" }] }),
      });

      service.updateSettings({ elevenLabsApiKey: "test-key" });
      const result = await service.testElevenLabsConnection();

      expect(result.success).toBe(true);
      expect(result.voiceCount).toBe(2);
    });

    it("should return error on failure", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        text: vi.fn().mockResolvedValue("Invalid API key"),
      });

      service.updateSettings({ elevenLabsApiKey: "bad-key" });
      const result = await service.testElevenLabsConnection();

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });
  });

  describe("testOpenAIConnection", () => {
    it("tests speech when OpenAI speaks", async () => {
      service.updateSettings({ openaiApiKey: "test-key", ttsProvider: "openai" });

      expect(await service.testOpenAIConnection()).toEqual({ success: true });
      expect(speechSockets).toHaveLength(1);

      speechError = "Model access denied";
      expect(await service.testOpenAIConnection()).toEqual({
        success: false,
        error: "Model access denied",
      });
    });

    it("tests transcription when OpenAI only transcribes", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ text: "" }),
      });
      service.updateSettings({ openaiApiKey: "test-key", ttsProvider: "elevenlabs" });

      expect(await service.testOpenAIConnection()).toEqual({ success: true });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("transcriptions"),
        expect.anything(),
      );
      expect(speechSockets).toHaveLength(0);
    });

    it("should return error when API key is missing", async () => {
      service.updateSettings({ openaiApiKey: undefined });
      const result = await service.testOpenAIConnection();

      expect(result.success).toBe(false);
      expect(result.error).toContain("not configured");
    });
  });

  describe("dispose", () => {
    it("should clean up resources", () => {
      service.dispose();
      // Should not throw
    });

    it("should stop speaking when disposed", () => {
      const handler = vi.fn();
      service.on("speakingEnd", handler);
      service.dispose();
      expect(handler).toHaveBeenCalled();
    });
  });

  describe("singleton", () => {
    it("should return the same instance", () => {
      const instance1 = getVoiceService();
      const instance2 = getVoiceService();
      expect(instance1).toBe(instance2);
    });

    it("should create new instance after reset", () => {
      const instance1 = getVoiceService();
      resetVoiceService();
      const instance2 = getVoiceService();
      expect(instance1).not.toBe(instance2);
    });
  });
});

describe("VoiceService events", () => {
  let service: VoiceService;

  beforeEach(() => {
    resetVoiceService();
    service = new VoiceService({ createSpeechSocket });
  });

  afterEach(() => {
    service.dispose();
  });

  it("should emit stateChange on state updates", () => {
    const handler = vi.fn();
    service.on("stateChange", handler);

    service.updateSettings({ enabled: true });

    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ isActive: true }));
  });

  it("should emit error event on API errors", async () => {
    const errorHandler = vi.fn();
    service.on("error", errorHandler);

    service.updateSettings({
      enabled: true,
      ttsProvider: "elevenlabs",
      elevenLabsApiKey: "test-key",
    });

    mockFetch.mockResolvedValueOnce({
      ok: false,
      text: vi.fn().mockResolvedValue("API Error"),
    });

    await expect(service.speak("Hello")).rejects.toThrow();
    expect(errorHandler).toHaveBeenCalled();
  });

  it("should clear error state on successful speak", async () => {
    service.updateSettings({
      enabled: true,
      ttsProvider: "openai",
      openaiApiKey: "test-key",
    });

    // First call fails
    speechError = "API Error";
    await expect(service.speak("Hello")).rejects.toThrow();
    expect(service.getState().error).toBeDefined();

    // Second call succeeds
    speechError = undefined;
    await service.speak("Hello again");
    // Error should be cleared (undefined)
    expect(service.getState().error).toBeUndefined();
  });
});

describe("VoiceService STT edge cases", () => {
  let service: VoiceService;

  beforeEach(() => {
    resetVoiceService();
    service = new VoiceService({ createSpeechSocket });
    vi.clearAllMocks();
  });

  afterEach(() => {
    service.dispose();
  });

  it("should throw descriptive error when sttProvider is elevenlabs without OpenAI key", async () => {
    service.updateSettings({
      enabled: true,
      sttProvider: "elevenlabs",
      openaiApiKey: undefined,
    });

    const audioBuffer = Buffer.from("test audio data");
    await expect(service.transcribe(audioBuffer)).rejects.toThrow(
      "ElevenLabs does not provide speech-to-text",
    );
  });

  it("should fall back to OpenAI when sttProvider is elevenlabs with OpenAI key", async () => {
    service.updateSettings({
      enabled: true,
      sttProvider: "elevenlabs",
      openaiApiKey: "test-openai-key",
      language: "en-US",
    });

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({ text: "Transcribed text" }),
    });

    const audioBuffer = Buffer.from("test audio data");
    const result = await service.transcribe(audioBuffer);

    expect(result).toBe("Transcribed text");
    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining("transcriptions"),
      expect.any(Object),
    );
  });
});
