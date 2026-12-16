import type { DecisionImage, DecisionQuestion } from "../types";

export const TEST_API_KEY = "sk-test-SECRET-key-0123456789";
export const SECRET_STATE_TEXT =
  "User said: please send the report to dana@example.com. Screen shows button Send. TOKEN=hunter2";

/** A small buffer that starts like a JPEG (the validator checks the SOI marker only). */
export function makeJpeg(bytes = 64, fill = 0x41): Buffer {
  const buffer = Buffer.alloc(bytes, fill);
  buffer[0] = 0xff;
  buffer[1] = 0xd8;
  buffer[2] = 0xff;
  buffer[3] = 0xe0;
  return buffer;
}

export function makeImage(width = 800, height = 600, bytes = 64): DecisionImage {
  return { jpeg: makeJpeg(bytes), width, height };
}

export const YESNO: DecisionQuestion = {
  id: "action_risky",
  kind: "yesno",
  question: "Is the pending action risky?",
};
export const CHOICE: DecisionQuestion = {
  id: "intent",
  kind: "choice",
  question: "What does the user want?",
  options: ["continue", "pause", "stop"],
};
export const SCORE: DecisionQuestion = {
  id: "progress",
  kind: "score",
  question: "How far along is the step?",
  levels: ["not started", "halfway", "done"],
};
export const ALL_KINDS: DecisionQuestion[] = [YESNO, CHOICE, SCORE];

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** A fetch that never answers on its own and rejects once its signal aborts. */
export function hangingFetch(): typeof fetch {
  return ((_url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("request aborted")), {
        once: true,
      });
    })) as typeof fetch;
}

/** A fetch that ignores its signal and never settles. */
export function deafFetch(): typeof fetch {
  return (() => new Promise<Response>(() => {})) as typeof fetch;
}

export interface CapturedRequest {
  url: string;
  method?: string;
  headers: Headers;
  redirect?: RequestRedirect;
  body: Record<string, unknown>;
}

/** Wraps responses in a fetch mock that records each request. */
export function recordingFetch(respond: () => Response | Promise<Response>) {
  const requests: CapturedRequest[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({
      url: String(url),
      method: init?.method,
      redirect: init?.redirect,
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return respond();
  }) as typeof fetch;
  return { fetchImpl, requests };
}

/** Everything that reached the mocked logger, as one string. */
export function loggedText(calls: unknown[][]): string {
  return calls
    .map((args) =>
      args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "),
    )
    .join("\n");
}
