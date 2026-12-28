import { lazy, Suspense, useEffect, useState } from "react";
import {
  COMPUTER_SCREEN_OPEN_EVENT,
  type ComputerScreenRequest,
} from "../renderer/host/browser-computer-bridge";

const ComputerScreenDialog = lazy(() =>
  import("./ComputerScreenDialog").then((module) => ({ default: module.ComputerScreenDialog })),
);

/** Shows a computer's live screen when the app asks for one, as the desktop app's window does. */
export function ComputerScreenHost() {
  const [request, setRequest] = useState<ComputerScreenRequest | null>(null);
  useEffect(() => {
    const open = (event: Event) =>
      setRequest((event as CustomEvent<ComputerScreenRequest>).detail ?? null);
    window.addEventListener(COMPUTER_SCREEN_OPEN_EVENT, open);
    return () => window.removeEventListener(COMPUTER_SCREEN_OPEN_EVENT, open);
  }, []);
  if (!request) return null;
  return (
    <Suspense fallback={null}>
      <ComputerScreenDialog
        key={request.taskId}
        request={request}
        onClose={() => setRequest(null)}
      />
    </Suspense>
  );
}
