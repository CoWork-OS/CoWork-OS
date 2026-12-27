import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveBotConversationProjection } from "../../../shared/bot-lifecycle";
import { BOT_FILE_ACCESS_OPTIONS } from "../../../shared/bot-containment";
import type { Task, TaskEvent } from "../../../shared/types";
import type { AgentRoleData } from "../../../electron/preload";
import { changeLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import {
  builtinAccessProfileKey,
  localizedAccessProfileDescription,
  localizedAccessProfileOptionLabel,
} from "../../utils/access-profile-label";
import { botCapabilityRows } from "../../utils/bot-capabilities-copy";
import {
  localizeBotAttentionDetail,
  localizeBotProjectionText,
  localizeBotStateLabel,
  localizeBotTeammateDetail,
} from "../../utils/bot-projection-labels";
import { capabilitySummary } from "../../utils/__tests__/bot-capability-fixtures";
import { buildTeamModel, describeTeamSchedule } from "../../utils/team-view";
import { AgentRoleEditor } from "../AgentRoleEditor";
import { BotCollaborationHeader } from "../BotCollaborationHeader";
import { getTaskBadge } from "../DevicesPanel";
import { BotsPane } from "../BotsPane";
import {
  chooseResponsibilityOperation,
  responsibilityOperationChoices,
} from "../ResponsibilityOperationEditor";
import { TeamDeviceCard } from "../team/TeamDeviceCard";

// Server rendering reads the server snapshot of the language store; point the hook at the
// live store so the fixtures render in the language selected for each case.
vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage } = await import("../../i18n");
  return { ...actual, useLanguage: () => getLanguage() };
});

const noop = () => undefined;

const role = {
  id: "role-1",
  name: "permissions",
  displayName: "Seniority",
  description: "Permiso de solo lectura",
  icon: "mascot:assist",
  color: "#6D28D9",
  capabilities: ["code"],
  autonomyLevel: "lead",
  isActive: true,
  sortOrder: 1,
  createdAt: 1,
  updatedAt: 2,
} as unknown as AgentRoleData;

afterEach(async () => {
  await changeLanguage("en");
});

describe("Lote 7 · bots, equipo y dispositivos en es-ES", () => {
  it("muestra los textos de un bot nuevo en español y conserva nombres literales", async () => {
    await changeLanguage("es-ES");
    const empty = renderToStaticMarkup(
      createElement(BotsPane, {
        roles: [],
        tasks: [],
        selectedTaskId: null,
        onSelectTask: noop,
      }),
    );
    expect(empty).toContain('lang="es-ES"');
    expect(empty).toContain("Aún no hay bots");
    expect(empty).toContain("Crear bot");
    expect(empty).toContain('placeholder="Buscar bots..."');

    const bot = {
      id: "bot-1",
      name: "needs-you-bot",
      displayName: "Needs you",
      description: "Bot con un nombre que coincide con una etiqueta fija",
      icon: "mascot:assist",
      isActive: true,
    };
    const markup = renderToStaticMarkup(
      createElement(BotsPane, {
        roles: [bot],
        tasks: [],
        selectedTaskId: null,
        onSelectTask: noop,
      }),
    );
    expect(markup).toContain(">Needs you</span>");
    expect(markup).toContain("Listo para otro mensaje");
    expect(markup).toContain("Aún no hay mensajes");
  });

  it("actualiza el editor de permisos al cambiar a es-ES y conserva el borrador", async () => {
    await changeLanguage("en");
    const english = renderToStaticMarkup(
      createElement(AgentRoleEditor, {
        role,
        isCreating: false,
        onSave: noop,
        onCancel: noop,
        error: null,
      }),
    );
    expect(english).toContain('lang="en"');
    expect(english).toContain("Basic Info");
    expect(english).toContain("Save Changes");
    expect(english).toContain("Seniority");
    expect(english).toContain("Permiso de solo lectura");

    await changeLanguage("es-ES");
    const spanish = renderToStaticMarkup(
      createElement(AgentRoleEditor, {
        role,
        isCreating: false,
        onSave: noop,
        onCancel: noop,
        error: null,
      }),
    );
    expect(spanish).toContain('lang="es-ES"');
    expect(spanish).toContain("Información básica");
    expect(spanish).toContain("Guardar cambios");
    expect(spanish).not.toContain("Basic Info");
    expect(translate("es-ES", "team.model.fact.seniority")).toBe("Categoría");
    expect(translate("es-ES", "bots.roleEditor.capability.code.label")).toBe("Código");
    // The draft values are user data: a name matching a fixed label and a Spanish
    // description stay exactly as entered in the form.
    expect(spanish).toContain('value="Seniority"');
    expect(spanish).not.toContain('value="Categoría"');
    expect(spanish).toContain("Permiso de solo lectura");
  });

  it("describe perfiles y operaciones en español sin cambiar el valor del formulario", () => {
    expect(
      localizedAccessProfileOptionLabel("es-ES", {
        id: "ask_for_approval",
        label: "Ask for approval",
      }),
    ).toBe("Pedir aprobación");
    const builtinProfile = { id: "full_access", label: "Full access", description: "Full access" };
    expect(localizedAccessProfileOptionLabel("es-ES", builtinProfile)).toBe("Acceso completo");
    expect(localizedAccessProfileDescription("es-ES", builtinProfile)).toContain(
      "Acceso local y de red",
    );
    expect(builtinProfile.id).toBe("full_access");
    const customProfile = {
      id: "custom_read_only",
      label: "Solo lectura",
      description: "Permiso de solo lectura",
    };
    expect(localizedAccessProfileOptionLabel("es-ES", customProfile)).toBe("Solo lectura");
    expect(localizedAccessProfileDescription("es-ES", customProfile)).toBe(
      "Permiso de solo lectura",
    );
    expect(customProfile.id).toBe("custom_read_only");

    const constructorProfile = {
      id: "constructor",
      label: "Perfil de constructor",
      description: "Descripción personalizada del constructor",
    };
    expect(builtinAccessProfileKey("constructor")).toBeNull();
    expect(localizedAccessProfileOptionLabel("es-ES", constructorProfile)).toBe(
      "Perfil de constructor",
    );
    expect(localizedAccessProfileDescription("es-ES", constructorProfile)).toBe(
      "Descripción personalizada del constructor",
    );
    expect(constructorProfile).toEqual({
      id: "constructor",
      label: "Perfil de constructor",
      description: "Descripción personalizada del constructor",
    });

    const choices = responsibilityOperationChoices("read", "es-ES");
    const file = choices.find(
      (choice) => choice.connectorId === "workspace_files" && choice.method === "read_file",
    )!;
    expect(file.label).toBe("Archivo de este espacio de trabajo");
    expect(file.resourceHint).toContain("Ruta relativa a este espacio de trabajo");
    const selected = chooseResponsibilityOperation(
      { connectorId: "", method: "", resourceId: "" },
      file,
    );
    expect(selected).toEqual({
      connectorId: "workspace_files",
      method: "read_file",
      resourceId: "",
    });
    // A localized permission option label never changes the option value submitted.
    expect(translate("es-ES", "bots.options.fileAccess.own_folder.label")).toBe(
      "Su propia carpeta",
    );
    expect(BOT_FILE_ACCESS_OPTIONS.find((option) => option.value === "own_folder")?.label).toBe(
      "Its own folder",
    );
  });

  it("muestra un dispositivo sin conexión y conserva su nombre literal", async () => {
    await changeLanguage("es-ES");
    const model = buildTeamModel({
      roles: [],
      cronJobs: [],
      routines: [],
      devices: [{ id: "mini", name: "Offline", role: "remote", status: "disconnected" }],
      tasks: [],
      attention: [],
      workspaceNames: new Map(),
      localLabel: "Este ordenador",
      now: Date.now(),
      language: "es-ES",
    });
    const remote = model.devices.find((device) => device.id === "mini")!;
    expect(remote.statusLabel).toBe("Sin conexión");
    const markup = renderToStaticMarkup(
      createElement(TeamDeviceCard, { device: remote, onOpen: noop }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Offline");
    expect(markup).toContain("Sin conexión");
    expect(markup).toContain("Nada en ejecución");
  });

  it("mantiene los permisos y etiquetas del bot en español", async () => {
    await changeLanguage("es-ES");
    const rows = botCapabilityRows(capabilitySummary(), { language: "es-ES" });
    const ok = rows.find((row) => row.id === "ok")!;
    expect(ok.label).toBe("Necesita tu visto bueno");
    expect(ok.summary).toContain("Puede hacer solo: Sin límite");
    expect(translate("es-ES", "team.accessProfiles.fullAccess.description")).toContain(
      "Acceso local y de red",
    );
  });

  it("selecciona singulares, plurales y parámetros en equipo y bots", () => {
    expect(describeTeamSchedule({ kind: "every", everyMs: 60_000 }, "es-ES")).toBe("Cada minuto");
    expect(describeTeamSchedule({ kind: "every", everyMs: 5 * 60_000 }, "es-ES")).toBe(
      "Cada 5 minutos",
    );
    expect(
      describeTeamSchedule({ kind: "cron", expr: "0 9 * * *", tz: "Europe/Madrid" }, "es-ES"),
    ).toBe("Cron 0 9 * * * (Europe/Madrid)");
    expect(
      describeTeamSchedule({ kind: "cron", expr: "0 9 * * *", tz: "Europe/Madrid" }, "en"),
    ).toBe("Cron 0 9 * * * (Europe/Madrid)");

    expect(localizeBotProjectionText("es-ES", "Waiting for Review bot to reply")).toBe(
      "Esperando respuesta de Review bot",
    );
    expect(localizeBotProjectionText("es-ES", "Reply received from Review bot")).toBe(
      "Respuesta recibida de Review bot",
    );
    expect(
      localizeBotProjectionText("es-ES", "No reply from Review bot; partial result available"),
    ).toBe("Sin respuesta de Review bot; resultado parcial disponible");
    expect(localizeBotProjectionText("es-ES", "Reply queued for Review bot")).toBe(
      "Respuesta en cola para Review bot",
    );
    expect(
      localizeBotProjectionText("es-ES", "Message delivered to Review bot; waiting for a reply"),
    ).toBe("Mensaje entregado a Review bot; esperando respuesta");
    expect(localizeBotProjectionText("es-ES", "No reply from Review bot")).toBe(
      "Sin respuesta de Review bot",
    );
    expect(localizeBotProjectionText("es-ES", "Failed")).toBe("Failed");
    expect(localizeBotProjectionText("es-ES", "constructor")).toBe("constructor");
    expect(localizeBotProjectionText("en", "Waiting for Review bot to reply")).toBe(
      "Waiting for Review bot to reply",
    );
    expect(localizeBotProjectionText("es-ES", "Review bot has a custom label")).toBe(
      "Review bot has a custom label",
    );

    expect(localizeBotStateLabel("es-ES", "failed", "Couldn't finish")).toBe("No se pudo terminar");
    expect(localizeBotStateLabel("es-ES", "failed", "Failed")).toBe("Fallido");
    expect(localizeBotTeammateDetail("es-ES", { state: "failed", detail: "Needs recovery" })).toBe(
      "Necesita recuperación",
    );
    expect(localizeBotTeammateDetail("es-ES", { state: "failed", detail: "constructor" })).toBe(
      "constructor",
    );
    expect(
      localizeBotAttentionDetail("es-ES", { kind: "failed", detail: "constructor" }, "constructor"),
    ).toBe("constructor");
    expect(
      localizeBotAttentionDetail("es-ES", { kind: "failed", detail: "Failed" }, "Failed"),
    ).toBe("Failed");
  });

  it("conserva resultados, errores y nombres literales y traduce solo estados del sistema", async () => {
    await changeLanguage("es-ES");
    const projection = {
      state: "failed" as const,
      stateLabel: "Couldn’t finish",
      stateDetail: "constructor",
      activityLabel: "Failed",
      lastActivityAt: 1_000,
      collaborators: ["Failed"],
      teammates: [
        { id: "teammate-1", label: "constructor", state: "failed" as const, detail: "constructor" },
      ],
      collaborationSummary: "constructor",
      handoffs: [],
      attention: {
        kind: "failed" as const,
        title: "The bot could not finish",
        detail: "constructor",
      },
      outcome: { state: "failed" as const, summary: "Failed" },
    };
    const markup = renderToStaticMarkup(
      createElement(BotCollaborationHeader, {
        task: { status: "failed", error: "constructor", resultSummary: "Failed" },
        botName: "Failed",
        conversationProjection: projection,
      }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("No se pudo terminar");
    expect(markup).toContain("El bot no pudo terminar");
    expect(markup).toContain(">Failed</span>");
    expect(markup).toContain("constructor");
    expect(markup).not.toContain("Fallido");
  });

  it("traduce Failed como estado derivado y conserva Failed como resumen externo", async () => {
    await changeLanguage("es-ES");
    const projection = deriveBotConversationProjection({
      task: { status: "failed", error: null, resultSummary: "Failed" },
      botName: "Failed",
    });
    expect(projection.state).toBe("failed");
    expect(projection.stateLabel).toBe("Failed");
    expect(projection.outcome?.summary).toBe("Failed");
    expect(localizeBotStateLabel("es-ES", projection.state, projection.stateLabel)).toBe("Fallido");
    expect(localizeBotProjectionText("es-ES", "Failed")).toBe("Failed");

    const markup = renderToStaticMarkup(
      createElement(BotCollaborationHeader, {
        task: { status: "failed", error: null, resultSummary: "Failed" },
        botName: "Failed",
        conversationProjection: projection,
      }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain("Fallido");
    expect(markup).toContain(">Failed</span>");
    expect(markup).toContain("El bot no pudo terminar");
  });

  it("conserva el error externo de un compañero aunque coincida con el mensaje de reserva", async () => {
    await changeLanguage("es-ES");
    const event = {
      id: "agent-failed",
      taskId: "task-1",
      timestamp: 1_000,
      type: "agent_failed",
      schemaVersion: 2,
      payload: { error: "Review the teammate result." },
    } as TaskEvent;
    const task = { status: "executing", error: null, resultSummary: undefined } as const;
    const projection = deriveBotConversationProjection({
      task,
      botName: "Atlas",
      events: [event],
    });
    expect(projection.attention).toMatchObject({
      kind: "failed",
      title: "A teammate needs recovery",
      detail: "Review the teammate result.",
      detailSource: "external",
    });
    expect(projection.attention?.detailSource).toBe("external");
    expect(localizeBotAttentionDetail("es-ES", projection.attention!)).toBe(
      "Review the teammate result.",
    );

    const markup = renderToStaticMarkup(
      createElement(BotCollaborationHeader, {
        task,
        botName: "Atlas",
        events: [event],
        conversationProjection: projection,
      }),
    );
    expect(markup).toContain("Un compañero necesita recuperación");
    expect(markup).toContain("Review the teammate result.");
    expect(markup).not.toContain("Revisa el resultado del compañero.");
  });

  it("traduce el mensaje de reserva cuando agent_failed no aporta texto", async () => {
    await changeLanguage("es-ES");
    const event = {
      id: "agent-failed-empty",
      taskId: "task-1",
      timestamp: 1_000,
      type: "agent_failed",
      schemaVersion: 2,
      payload: {},
    } as TaskEvent;
    const task = { status: "executing", error: null, resultSummary: undefined } as const;
    const projection = deriveBotConversationProjection({
      task,
      botName: "Atlas",
      events: [event],
    });
    expect(projection.attention).toMatchObject({
      kind: "failed",
      title: "A teammate needs recovery",
      detail: "Review the teammate result.",
      detailSource: "system",
    });
    expect(projection.attention?.detailSource).toBe("system");
    expect(localizeBotAttentionDetail("es-ES", projection.attention!)).toBe(
      "Revisa el resultado del compañero.",
    );

    const markup = renderToStaticMarkup(
      createElement(BotCollaborationHeader, {
        task,
        botName: "Atlas",
        events: [event],
        conversationProjection: projection,
      }),
    );
    expect(markup).toContain("Revisa el resultado del compañero.");
    expect(markup).not.toContain("Review the teammate result.");
  });

  it("pasa el idioma activo a las horas y etiquetas compartidas de equipo y dispositivos", async () => {
    await changeLanguage("es-ES");
    const teamSource = readFileSync(
      fileURLToPath(new URL("../team/TeamView.tsx", import.meta.url)),
      "utf8",
    );
    expect(teamSource).toContain("formatHomeSessionTime(item.at, now, language)");
    const badge = getTaskBadge({ status: "completed", terminalStatus: "ok" } as Task, "es-ES");
    expect(badge.label).toBe("Completado");
  });
});
