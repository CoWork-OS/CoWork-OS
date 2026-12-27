import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { MCPRegistryBrowser } from "../MCPRegistryBrowser";

const registryState = vi.hoisted(() => vi.fn());

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => [registryState() ?? initial, vi.fn()],
    useEffect: vi.fn(),
    useMemo: (factory: () => unknown) => factory(),
    useRef: (current: unknown) => ({ current }),
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  };
});

type ButtonProps = { children?: ReactNode; onClick?: () => Promise<void> };

function findInstallButton(node: ReactNode): ReactElement<ButtonProps> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findInstallButton(child);
      if (match) return match;
    }
    return;
  }
  if (!isValidElement<ButtonProps>(node)) return;
  if (node.type === "button" && node.props.children === "Install") return node;
  return findInstallButton(node.props.children);
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

it("shows the registry install failure in the language current when the host rejects", async () => {
  let rejectInstall!: (reason?: unknown) => void;
  const install = {
    promise: new Promise<void>((_, reject) => {
      rejectInstall = reject;
    }),
    reject: (reason?: unknown) => rejectInstall(reason),
  };
  const installMCPServer = vi.fn(() => install.promise);
  const alert = vi.fn();
  vi.stubGlobal("window", { electronAPI: { installMCPServer } });
  vi.stubGlobal("alert", alert);
  await changeLanguage("en");

  registryState.mockReturnValueOnce({
    servers: [
      {
        id: "filesystem",
        name: "Filesystem",
        description: "External description",
        version: "1.0.0",
        author: "Publisher",
        installMethod: "npm",
        transport: "stdio",
        tools: [],
        tags: [],
      },
    ],
  });
  const button = findInstallButton(MCPRegistryBrowser({}));
  expect(button?.props.onClick).toBeTypeOf("function");
  const operation = button?.props.onClick?.();
  expect(installMCPServer).toHaveBeenCalledWith("filesystem");

  await changeLanguage("es-ES");
  install.reject(new Error("Host rejected {entryId}: quota exceeded"));
  await operation;

  expect(alert).toHaveBeenCalledOnce();
  expect(alert).toHaveBeenCalledWith(
    "No se pudo preparar Filesystem: Host rejected {entryId}: quota exceeded",
  );
});
