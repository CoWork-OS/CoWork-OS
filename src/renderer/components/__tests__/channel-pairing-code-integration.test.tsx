import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, getLanguage } from "../../i18n";
import { TelegramSettings } from "../TelegramSettings";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as Array<() => void>,
  index: 0,
}));

// Drive TelegramSettings state and handlers in Node while rendering the real PairingCodeDisplay.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const index = hooks.index++;
    if (!(index in hooks.states)) hooks.states[index] = initial;
    return [hooks.states[index], (value: unknown) => (hooks.states[index] = value)];
  },
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void) => hooks.effects.push(effect),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock("../ChannelOwnerSettings", () => ({ ChannelOwnerSettings: () => null }));
vi.mock("../ContextPolicySettings", () => ({ ContextPolicySettings: () => null }));
vi.mock("../ResearchChannelsSettings", () => ({ ResearchChannelsSettings: () => null }));
vi.mock("../ChannelSpecializationSettings", () => ({
  ChannelSpecializationSettings: () => null,
}));

function render() {
  hooks.index = 0;
  hooks.effects = [];
  return TelegramSettings({});
}

type Element = ReactElement<{
  children?: unknown;
  onClick?: () => Promise<void>;
}>;

function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}

function button(tree: Element, label: string) {
  const entry = elements(tree).find(
    (node) => node.type === "button" && node.props.children === label,
  );
  if (!entry?.props.onClick) throw new Error(`Button not found: ${label}`);
  return entry.props.onClick;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  hooks.states = [];
  await changeLanguage("en");
});

describe("Channel settings + PairingCodeDisplay integration (lotes 7 + 13)", () => {
  it("renders TelegramSettings with the real PairingCodeDisplay in EN and ES-ES", async () => {
    const code = "TG-9876";
    const generateGatewayPairing = vi.fn().mockResolvedValue(code);
    vi.stubGlobal("window", {
      electronAPI: {
        getGatewayChannels: vi.fn().mockResolvedValue([
          {
            id: "telegram-fixture",
            type: "telegram",
            name: "Team Telegram",
            status: "connected",
            enabled: true,
            securityMode: "pairing",
            config: { groupRoutingMode: "mentionsOrCommands" },
          },
        ]),
        getGatewayUsers: vi.fn().mockResolvedValue([]),
        listContextPolicies: vi.fn().mockResolvedValue([]),
        generateGatewayPairing,
      },
    });

    render();
    hooks.effects[0]();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(getLanguage()).toBe("en");
    const enBefore = renderToStaticMarkup(render());
    expect(enBefore).toContain('lang="en"');
    expect(enBefore).toContain("Generate DM Code");

    await button(render(), "Generate DM Code")();
    expect(generateGatewayPairing).toHaveBeenCalledWith("telegram-fixture", "");

    const enPaired = renderToStaticMarkup(render());
    expect(enPaired).toContain(`class="code-value">${code}</div>`);
    expect(enPaired).toContain('aria-label="Copy to clipboard"');
    expect(enPaired).toContain("Share this code with the user who wants to connect.");

    await changeLanguage("es-ES");
    expect(getLanguage()).toBe("es-ES");
    const esPaired = renderToStaticMarkup(render());
    expect(esPaired).toContain('lang="es-ES"');
    expect(esPaired).toContain(`class="code-value">${code}</div>`);
    expect(esPaired).toContain('aria-label="Copiar al portapapeles"');
    expect(esPaired).toContain("Comparte este código con el usuario que quiera conectarse.");
  });
});
