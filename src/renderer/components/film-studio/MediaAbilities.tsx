import { useEffect, useState } from "react";
import { AudioLines, Clapperboard } from "lucide-react";
import type { MCPConnectorChoice } from "../../../shared/connectors-off";
import { STUDIO_LIMITS, type StudioSeat } from "../../../shared/studio";
import { GEMINI_MEDIA, type GeminiMediaKind, STUDIO_MEDIA } from "../../../shared/studio-media";
import { Button, Dialog } from "./primitives";

type Provider = (typeof STUDIO_MEDIA)[number];

export function mediaRequest(provider: Provider, request: string, tool: string, body: string) {
  if (provider.id === "musectl") {
    const prefix = `${request} with ${provider.name} MCP (${tool}).`;
    if (tool === "musectl_auth_status" || tool === "musectl_get_credits") {
      return [
        `${prefix} Only report the status. Do not generate media, sign in, upload anything or spend credits.`,
        body,
      ].join("\n");
    }
    return [
      prefix,
      "Check the remaining quota first. Ask me before uploading or spending quota. Do not change server settings, retry a generation or switch providers. Report the output path for review.",
      body,
    ].join("\n");
  }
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

export function geminiMediaRequest(kind: GeminiMediaKind, body: string) {
  const request =
    kind === "audio"
      ? "Create spoken audio"
      : kind === "image"
        ? "Create an image"
        : "Create a video";
  return [
    `${request} with Google Gemini using gemini_create_media (kind="${kind}").`,
    "Use only this tool. Ask for any missing brief or script. Submit once, wait for approval and share the saved file path. Do not retry or switch providers.",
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
  const [gemini, setGemini] = useState<"checking" | "ready" | "missing" | "unknown">("checking");
  const [choices, setChoices] = useState<MCPConnectorChoice[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const supported = recipients.length === 1 && recipients[0].runtime.kind === "provider";
  const api = window.electronAPI;

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => api.getLLMConfigStatus())
      .then(({ providers }) => {
        if (active)
          setGemini(
            providers.some((p) => p.type === "gemini" && p.configured) ? "ready" : "missing",
          );
      })
      .catch(() => {
        if (active) setGemini("unknown");
      });
    return () => {
      active = false;
    };
  }, [api]);

  function choose(message: string) {
    if (message.length > STUDIO_LIMITS.message) {
      setError("Shorten the message to make room for the media request.");
      return;
    }
    onChoose(message);
  }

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
      if (provider.connection === "oauth" && server?.enabled !== false) {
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
      <section aria-label="Google Gemini">
        <div className="fs-row">
          <Clapperboard size={16} aria-hidden="true" />
          <strong>Google Gemini</strong>
          <span className="fs-quiet">
            {gemini === "ready"
              ? "API key configured"
              : gemini === "checking"
                ? "Checking…"
                : gemini === "missing"
                  ? "API key required"
                  : "Could not check API key"}
          </span>
          {gemini !== "checking" && gemini !== "ready" && (
            <Button
              size="sm"
              onClick={() => {
                onClose();
                window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "llm" } }));
              }}
            >
              Set up
            </Button>
          )}
        </div>
        <p className="fs-quiet">
          {gemini === "ready"
            ? "Nano Banana images, Omni videos and Flash TTS speech. Each generation needs your approval."
            : "Use the Google Gemini API key in model settings."}
        </p>
        <div className="fs-row">
          {(Object.keys(GEMINI_MEDIA) as GeminiMediaKind[]).map((kind) => (
            <Button
              key={kind}
              size="sm"
              disabled={gemini !== "ready" || !supported || busy}
              onClick={() => choose(geminiMediaRequest(kind, body))}
            >
              {GEMINI_MEDIA[kind].label}
            </Button>
          ))}
        </div>
      </section>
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
          const Icon =
            provider.id === "fal" || provider.id === "musectl" ? Clapperboard : AudioLines;
          const noSpend =
            ready &&
            provider.id === "musectl" &&
            !tools.some((tool) =>
              ["musectl_generate_video", "musectl_generate_image", "musectl_voice_tts"].includes(
                tool,
              ),
            );
          return (
            <section key={provider.id} aria-label={provider.name}>
              <div className="fs-row">
                <Icon size={16} aria-hidden="true" />
                <strong>{provider.name}</strong>
                <span className="fs-quiet">{status}</span>
                {!blocked && (!ready || noSpend) && (
                  <Button
                    size="sm"
                    disabled={
                      busy || server?.status === "connecting" || server?.status === "reconnecting"
                    }
                    onClick={() => void connect(provider, server)}
                  >
                    {noSpend
                      ? "Settings"
                      : provider.connection === "oauth" && server?.enabled !== false
                        ? "Sign in"
                        : "Set up"}
                  </Button>
                )}
              </div>
              {!ready && !blocked && <p className="fs-quiet">{provider.setup}</p>}
              {noSpend && (
                <p className="fs-quiet">
                  Generation is off. Connecting the server does not sign you in to Muse.
                </p>
              )}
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
                        choose(mediaRequest(provider, ability.request, tool, body));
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
