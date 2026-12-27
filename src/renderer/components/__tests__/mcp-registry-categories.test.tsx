import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

type ElementProps = { children?: ReactNode; className?: string; value?: string };

function collectElements(
  node: ReactNode,
  predicate: (element: ReactElement<ElementProps>) => boolean,
): ReactElement<ElementProps>[] {
  const found: ReactElement<ElementProps>[] = [];
  const visit = (child: ReactNode): void => {
    if (Array.isArray(child)) {
      for (const item of child) visit(item);
      return;
    }
    if (!isValidElement<ElementProps>(child)) return;
    if (predicate(child)) found.push(child);
    visit(child.props.children);
  };
  visit(node);
  return found;
}

function server(id: string, category: string) {
  return {
    id,
    name: id,
    description: `${id} description`,
    version: "1.0.0",
    author: "Publisher",
    installMethod: "npm",
    transport: "stdio",
    tools: [],
    tags: [],
    category,
    verified: true,
  };
}

function renderBrowser(): ReactNode {
  registryState.mockReturnValueOnce({
    servers: [server("files", "database"), server("quantum", "quantum-computing")],
  });
  return MCPRegistryBrowser({});
}

function optionLabels(tree: ReactNode): string[] {
  return collectElements(tree, (element) => element.type === "option").map((element) =>
    String(element.props.children),
  );
}

function categoryBadges(tree: ReactNode): string[] {
  return collectElements(tree, (element) => element.props.className === "registry-category").map(
    (element) => String(element.props.children),
  );
}

describe("MCPRegistryBrowser category labels", () => {
  afterEach(async () => {
    await changeLanguage("en");
  });

  it("keeps the English labels for known categories", async () => {
    await changeLanguage("en");
    const tree = renderBrowser();
    expect(optionLabels(tree)).toEqual(["All Categories", "Database", "quantum-computing"]);
    expect(categoryBadges(tree)).toEqual(["Database", "quantum-computing"]);
  });

  it("translates known categories and falls back literally for unknown ones in Spanish", async () => {
    await changeLanguage("es-ES");
    const tree = renderBrowser();
    expect(optionLabels(tree)).toEqual([
      "Todas las categorías",
      "Base de datos",
      "quantum-computing",
    ]);
    expect(categoryBadges(tree)).toEqual(["Base de datos", "quantum-computing"]);
  });
});
