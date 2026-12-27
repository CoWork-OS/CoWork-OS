import { isValidElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage } from "../../i18n";
import { ExtensionsSettings } from "../ExtensionsSettings";

// Drives the component's useState calls in declaration order: extensions, loading, then
// the rest keep their initial values.
const stateQueue = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const value = stateQueue.values[stateQueue.index] ?? initial;
      stateQueue.index += 1;
      return [value, vi.fn()];
    },
    useEffect: vi.fn(),
    useMemo: (factory: () => unknown) => factory(),
    useRef: (current: unknown) => ({ current }),
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  };
});

type ElementProps = { children?: ReactNode; className?: string };

function collectTextByClassName(node: ReactNode, className: string): string[] {
  const found: string[] = [];
  const visit = (child: ReactNode): void => {
    if (Array.isArray(child)) {
      for (const item of child) visit(item);
      return;
    }
    if (!isValidElement<ElementProps>(child)) return;
    if (child.props.className === className) found.push(String(child.props.children));
    visit(child.props.children);
  };
  visit(node);
  return found;
}

const PACK_EXTENSION = {
  name: "proof-lab",
  displayName: "Proof Lab",
  version: "1.0.0",
  description: "A skill pack",
  author: "CoWork OS",
  type: "pack",
  state: "active",
  path: "/extensions/proof-lab",
  loadedAt: 0,
} as const;

function renderSettings(): ReactNode {
  stateQueue.values = [[PACK_EXTENSION], false];
  stateQueue.index = 0;
  return ExtensionsSettings();
}

describe("ExtensionsSettings pack type label", () => {
  afterEach(async () => {
    await changeLanguage("en");
  });

  it("labels the pack type in English", async () => {
    await changeLanguage("en");
    const tree = renderSettings();
    expect(collectTextByClassName(tree, "extension-type")).toEqual(["Pack"]);
  });

  it("labels the pack type in Spanish", async () => {
    await changeLanguage("es-ES");
    const tree = renderSettings();
    expect(collectTextByClassName(tree, "extension-type")).toEqual(["Paquete"]);
  });
});
