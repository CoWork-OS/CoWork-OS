/** The address this computer connects to. One that listens everywhere is no address to open. */
export function localControlPlaneUrl(address: { host: string; port: number }): string {
  const { host, port } = address;
  if (host === "0.0.0.0" || host === "::") return `ws://127.0.0.1:${port}`;
  return `ws://${host.includes(":") ? `[${host}]` : host}:${port}`;
}
