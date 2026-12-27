import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, getLanguage } from "../../i18n";
import { DiscordSettings } from "../DiscordSettings";

const hooks = vi.hoisted(() => ({
  states: [] as unknown[],
  effects: [] as Array<() => void>,
  index: 0,
}));

// Drive the component's existing event handlers and state in Node, without a browser.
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
vi.mock("../ChannelSpecializationSettings", () => ({ ChannelSpecializationSettings: () => null }));

function render() {
  hooks.index = 0;
  hooks.effects = [];
  return DiscordSettings({});
}

type Element = ReactElement<{
  children?: unknown;
  onClick?: () => Promise<void>;
  onChange?: (event: { target: { value: string } }) => void;
  type?: string;
  placeholder?: string;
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

describe("Discord settings localization", () => {
  it("localizes the form without changing submitted values", async () => {
    const getGatewayChannels = vi.fn().mockResolvedValue([]);
    const addGatewayChannel = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("window", { electronAPI: { getGatewayChannels, addGatewayChannel } });
    render();
    hooks.effects[0]();
    await Promise.resolve();

    await changeLanguage("es-ES");
    const form = render();
    const html = renderToStaticMarkup(form);
    expect(html).toContain('lang="es-ES"');
    expect(html).toContain("Crea un bot en Discord Developer Portal");
    expect(html).toContain('value="pairing"');
    const inputs = elements(form).filter((node) => node.type === "input");
    inputs
      .find((node) => node.props.type === "password")
      ?.props.onChange?.({
        target: { value: "fixture-token" },
      });
    inputs
      .find((node) => node.props.placeholder === "123456789012345678")
      ?.props.onChange?.({
        target: { value: "123456789012345678" },
      });
    await button(render(), "Añadir bot de Discord")();
    expect(addGatewayChannel).toHaveBeenCalledWith({
      type: "discord",
      name: "Discord Bot",
      botToken: "fixture-token",
      applicationId: "123456789012345678",
      guildIds: undefined,
      securityMode: "pairing",
    });
  });

  it("translates the connection and pairing notice while preserving codes and provider errors", async () => {
    const error = 'Discord returned $& {traceId} "Bad request"';
    const code = "AB12-34CD";
    const getGatewayChannels = vi.fn().mockResolvedValue([
      {
        id: "discord-fixture",
        type: "discord",
        name: "Team Discord",
        status: "connected",
        enabled: true,
        securityMode: "pairing",
      },
    ]);
    const testGatewayChannel = vi.fn().mockResolvedValue({ success: false, error });
    const generateGatewayPairing = vi.fn().mockResolvedValue(code);
    vi.stubGlobal("window", {
      electronAPI: {
        getGatewayChannels,
        getGatewayUsers: vi.fn().mockResolvedValue([]),
        testGatewayChannel,
        generateGatewayPairing,
      },
    });
    render();
    hooks.effects[0]();
    await Promise.resolve();
    await Promise.resolve();
    expect(renderToStaticMarkup(render())).toContain(">Connected<");

    await changeLanguage("es-ES");
    expect(getLanguage()).toBe("es-ES");
    expect(renderToStaticMarkup(render())).toContain(">Conectado<");
    await button(render(), "Generar código de MD")();
    expect(generateGatewayPairing).toHaveBeenCalledWith("discord-fixture", "");
    const paired = renderToStaticMarkup(render());
    expect(paired).toContain(code);
    expect(paired).toContain("El usuario debe usar el comando /pair con este código");

    await button(render(), "Probar")();
    expect(testGatewayChannel).toHaveBeenCalledWith("discord-fixture");
    expect(renderToStaticMarkup(render())).toContain(
      "Discord returned $&amp; {traceId} &quot;Bad request&quot;",
    );
  });
});
