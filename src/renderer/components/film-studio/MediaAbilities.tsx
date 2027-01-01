import { useEffect, useState } from "react";
import { AudioLines, Clapperboard } from "lucide-react";
import type { MCPConnectorChoice } from "../../../shared/connectors-off";
import { STUDIO_LIMITS, type StudioSeat } from "../../../shared/studio";
import { STUDIO_MEDIA } from "../../../shared/studio-media";
import { Button, Dialog } from "./primitives";

type Provider = (typeof STUDIO_MEDIA)[number];

export function mediaRequest(provider: Provider, request: string, tool: string, body: string) {
  const advice =
    provider.id === "fal"
      ? "Check the model schema and price first. Track a pending job by its request ID without resubmitting."
      : provider.id === "elevenlabs-hosted"
        ? tool === "creative_transcribe_audio"
          ? "Provide the goal as context. Use the audio node or open the upload picker once. Wait for the upload without polling or resubmitting."
          : "Provide the goal as context. For speech, use a supplied voice ID or look one up with creative_list_voices. Estimate credits first with estimate_only where supported. Track the existing run with creative_get_flow_run_status without resubmitting. Share the canvas link."
        : "Use the configured media folder. Ask for any missing voice or file details.";
  return [
    `${request} with ${provider.name} MCP (${tool}). ${advice}`,
    "Confirm costs and uploads with me before proceeding. Save the result in this project for review. If the tool is unavailable, tell me.",
    body,
  ].join("\n");
}

export function MediaAbilities({
  recipients,
  body,
  onChoose,
  onClose,
}: {
  recipients: readonly StudioSeat[];
  body: string;
  onChoose: (message: string) => void;
  onClose: () => void;
}) {
  const [choices, setChoices] = useState<MCPConnectorChoice[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const supported = recipients.length === 1 && recipients[0].runtime.kind === "provider";
  const api = window.electronAPI;

  useEffect(() => {
    let current = 0;
    async function refresh() {
      const revision = ++current;
      try {
        const next = await api.getMCPConnectorChoices();
        if (revision === current) setChoices(next);
      } catch {
        if (revision === current)
          setError("Could not read media connections. Reopen Media to retry.");
      }
    }
    void refresh();
    const unsubscribe = api?.onMCPStatusChange?.(() => void refresh());
    return () => {
      current++;
      unsubscribe?.();
    };
  }, [api]);

  async function connect(provider: Provider, server?: MCPConnectorChoice) {
    setBusy(true);
    setError("");
    try {
      const { id } = server ?? (await api.installMCPServer(provider.id));
      if (provider.id !== "elevenlabs" && server?.enabled !== false) {
        const result = await api.authorizeMCPServer(id);
        if (result.status === "cancelled") setError("Sign-in cancelled.");
      } else {
        onClose();
        window.dispatchEvent(
          new CustomEvent("open-settings", { detail: { tab: "mcp", connector: id } }),
        );
      }
    } catch {
      setError(`Could not connect ${provider.name}. Check its setup in MCP Servers.`);
    } finally {
      setBusy(false);
      try {
        setChoices(await api.getMCPConnectorChoices());
      } catch {
        setError("Could not refresh media connections.");
      }
    }
  }

  return (
    <Dialog
      title="Studio media"
      onClose={onClose}
      description="Choose an ability to draft a message. Providers may charge credits when the agent runs a tool."
    >
      {!supported && <p>Select one CoWork OS model agent in the channel to use these abilities.</p>}
      {!choices && !error && <p role="status">Checking connections…</p>}
      {choices &&
        STUDIO_MEDIA.map((provider) => {
          const server = choices.find((entry) => entry.studioMedia?.registryId === provider.id);
          const tools = server?.studioMedia?.tools ?? [];
          const ready = server?.enabled && server.status === "connected" && !server.blockedByPolicy;
          const blocked = server?.blockedByPolicy;
          const status = blocked
            ? "Blocked by policy"
            : ready
              ? "Connected"
              : (server?.status ?? "Not installed");
          const Icon = provider.id === "fal" ? Clapperboard : AudioLines;
          return (
            <section key={provider.id} aria-label={provider.name}>
              <div className="fs-row">
                <Icon size={16} aria-hidden="true" />
                <strong>{provider.name}</strong>
                <span className="fs-quiet">{status}</span>
                {!blocked && !ready && (
                  <Button
                    size="sm"
                    disabled={
                      busy || server?.status === "connecting" || server?.status === "reconnecting"
                    }
                    onClick={() => void connect(provider, server)}
                  >
                    {provider.id !== "elevenlabs" && server?.enabled !== false
                      ? "Sign in"
                      : "Set up"}
                  </Button>
                )}
              </div>
              {!ready && !blocked && <p className="fs-quiet">{provider.setup}</p>}
              {ready && !tools.length && <p>No supported tools are enabled on this server.</p>}
              <div className="fs-row">
                {provider.abilities.map((ability) => {
                  const tool = ability.tools.find((name) => tools.includes(name));
                  return (
                    <Button
                      key={ability.label}
                      size="sm"
                      disabled={!ready || !tool || !supported || busy}
                      onClick={() => {
                        if (!tool) return;
                        const message = mediaRequest(provider, ability.request, tool, body);
                        if (message.length > STUDIO_LIMITS.message) {
                          setError("Shorten the message to make room for the media request.");
                          return;
                        }
                        onChoose(message);
                      }}
                    >
                      {ability.label}
                    </Button>
                  );
                })}
              </div>
            </section>
          );
        })}
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}
