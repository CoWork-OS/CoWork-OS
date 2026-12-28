import { pipeline } from "node:stream";
import { createWebSocketStream, WebSocket } from "ws";

const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Carries a desktop's screen between a signed-in page and the desktop's viewer on this computer.
 * Each side is read only as fast as the other takes it. Returns a function that cuts both at once.
 */
export function bridgeComputerScreen(
  page: WebSocket,
  url: string,
  onError: (error: Error) => void,
): () => void {
  const desktop = new WebSocket(url, ["binary"], {
    perMessageDeflate: false,
    handshakeTimeout: CONNECT_TIMEOUT_MS,
  });
  const cut = () => {
    page.terminate();
    desktop.terminate();
  };
  const pageStream = createWebSocketStream(page);
  const desktopStream = createWebSocketStream(desktop);
  let closed = false;
  // Ending a socket that is still connecting reports an error after its stream is gone.
  page.on("error", () => undefined);
  desktop.on("error", () => undefined);
  pipeline(pageStream, desktopStream, pageStream, (error) => {
    if (error && !closed && page.readyState === WebSocket.OPEN) onError(error);
    closed = true;
    cut();
  });
  page.once("close", () => {
    closed = true;
    cut();
  });
  return () => {
    closed = true;
    cut();
  };
}
