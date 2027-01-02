import http from "http";
import type { AddressInfo } from "net";
import { EnvHttpProxyAgent, fetch } from "undici";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFetchDispatcher, parseProxyList, SystemProxyDispatcher } from "../system-proxy";

describe("the system's proxy answer", () => {
  it.each([
    ["DIRECT", [null]],
    ["PROXY proxy.test:8080", ["http://proxy.test:8080"]],
    [
      "HTTPS a.test:443; SOCKS5 b.test:1080; DIRECT",
      ["https://a.test:443", "socks5://b.test:1080", null],
    ],
    ["SOCKS old.test:1080; DIRECT", [null]],
    ["", []],
  ])("%s", (answer, expected) => {
    expect(parseProxyList(answer)).toEqual(expected);
  });
});

describe("requests through the system's proxy", () => {
  const open: http.Server[] = [];
  const seen: string[] = [];
  let site = "";
  let proxy = "";

  const listen = async (server: http.Server): Promise<string> => {
    open.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  const get = async (url: string, answer: string | Error) => {
    const resolve = vi.fn(async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    const dispatcher = new SystemProxyDispatcher(resolve);
    try {
      const response = await fetch(url, { dispatcher, signal: AbortSignal.timeout(5_000) });
      return { text: await response.text(), resolve };
    } finally {
      await dispatcher.destroy();
    }
  };

  beforeEach(async () => {
    seen.length = 0;
    site = await listen(http.createServer((_request, response) => response.end("hello")));
    const server = http.createServer((request, response) => {
      // The proxy alone knows the name, as in an office network.
      seen.push(String(request.url));
      response.end("through the proxy");
    });
    server.on("connect", (request, socket) => {
      seen.push(`tunnel ${request.url}`);
      socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    });
    proxy = await listen(server);
  });
  afterEach(async () => {
    for (const server of open.splice(0)) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("go through it", async () => {
    const { text } = await get("http://model.invalid/v1", `PROXY ${proxy}`);
    expect(text).toBe("through the proxy");
    expect(seen).toEqual(["http://model.invalid/v1"]);
  });

  it("go through it in a tunnel when they are encrypted", async () => {
    await expect(get("https://model.invalid/v1", `PROXY ${proxy}`)).rejects.toThrow();
    expect(seen).toEqual(["tunnel model.invalid:443"]);
  });

  it("skip a proxy that is down when the list goes on", async () => {
    const { text } = await get("http://model.invalid/v1", `PROXY 127.0.0.1:1; PROXY ${proxy}`);
    expect(text).toBe("through the proxy");
  });

  it("fail when the only proxy is down, and do not go around it", async () => {
    await expect(get("http://model.invalid/v1", "PROXY 127.0.0.1:1")).rejects.toThrow();
  });

  it.each(["127.0.0.1", "localhost", "0.0.0.0"])("never use it for %s", async (host) => {
    const address = site.replace("127.0.0.1", host);
    const { text, resolve } = await get(`http://${address}/`, `PROXY ${proxy}`);
    expect(text).toBe("hello");
    expect(resolve).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it("report a failed direct request", async () => {
    await expect(get("http://model.invalid/", new Error("no settings"))).rejects.toThrow();
  });
});

describe("the choice of a proxy", () => {
  const resolver = async () => "DIRECT";
  it("prefers proxy variables, and works without Electron", () => {
    expect(createFetchDispatcher({}, resolver)).toBeInstanceOf(SystemProxyDispatcher);
    expect(createFetchDispatcher({ HTTPS_PROXY: "http://a.test:1" }, resolver)).toBeInstanceOf(
      EnvHttpProxyAgent,
    );
    expect(createFetchDispatcher({}, null)).toBeInstanceOf(EnvHttpProxyAgent);
  });
});
