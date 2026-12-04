import WebSocket from "ws";
import { MODEL } from "./budget";
import type { LiveVoiceSession, VoiceTransport } from "./session";

export function connectOpenAIVoice(
  apiKey: string,
  session: LiveVoiceSession,
  tasks: unknown,
): () => void {
  // Host-owned connection only: no key or provider session secret reaches the phone.
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${MODEL}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    maxPayload: 1024 * 1024,
    handshakeTimeout: 10000,
    followRedirects: false,
  });
  const transport: VoiceTransport = {
    send: (event) => {
      if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 256 * 1024)
        throw new Error("Voice transport unavailable");
      ws.send(JSON.stringify(event));
    },
    close: () => ws.terminate(),
  };
  // Install error listeners before binding: closing an in-flight handshake can emit
  // an error. Teardown must also work before the provider's open event.
  ws.on("error", () => session.close("Voice connection failed"));
  ws.on("close", () => session.close("Voice connection closed"));
  session.bindTransport(transport);
  ws.on("open", () => {
    try {
      session.attach(transport, tasks);
    } catch {
      session.close("Voice transport unavailable");
      ws.terminate();
    }
  });
  ws.on("message", (data) => {
    try {
      void session
        .event(JSON.parse(data.toString()))
        .catch(() => session.close("Voice protocol error"));
    } catch {
      session.close("Voice protocol error");
    }
  });
  // Never log provider errors, headers, session objects or task/audio content.
  return () => ws.terminate();
}
