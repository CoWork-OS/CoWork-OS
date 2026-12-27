import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../../i18n/useLanguage";
import { InboxManualCompose } from "../../InboxManualCompose";
import { InboxFilterMenu } from "../InboxFilterMenu";
import { InboxTaskAction } from "../InboxTaskAction";
import { InboxTriageBar } from "../InboxTriageBar";
import { DEFAULT_INBOX_LIST_FILTERS } from "../inbox-triage";

vi.mock("../../../i18n/useLanguage", () => ({ useLanguage: vi.fn(() => "en") }));

describe("Inbox components in Spanish", () => {
  afterEach(() => {
    vi.mocked(useLanguage).mockReturnValue("en");
  });

  it("renders the triage tabs and the Unread only switch in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(InboxTriageBar, {
        tab: "later",
        counts: { primary: 12, later: 2, archived: 1 },
        unreadOnly: true,
        onSelectTab: vi.fn(),
        onToggleUnreadOnly: vi.fn(),
      }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain(">Principal<span");
    expect(markup).toContain(">Más tarde<span");
    expect(markup).toContain(">Archivados<span");
    expect(markup).toContain("Solo no leídos");
    expect(markup).toContain('title="Mostrar solo el correo no leído"');
    expect(markup).toContain('aria-label="Clasificación"');
    expect(markup).toContain(
      'title="Correo pospuesto; vuelve a Principal cuando termina la posposición"',
    );
    // English chrome is gone.
    expect(markup).not.toContain(">Primary<span");
    expect(markup).not.toContain("Unread only");
  });

  it("renders the Filter button and its parameterized title in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(InboxFilterMenu, {
        filters: { category: "calendar", focus: "needsReply", domain: "all" },
        sort: "recent",
        layout: "classic",
        focusCounts: {},
        onChangeFilters: vi.fn(),
        onClearFilters: vi.fn(),
        onChangeSort: vi.fn(),
        onChangeLayout: vi.fn(),
        onReclassifyBacklog: vi.fn(),
      }),
    );
    expect(markup).toContain(">Filtrar</span>");
    expect(markup).toContain('title="Filtro: Calendario, Necesita respuesta"');
    expect(markup).toContain('data-active-filters="2"');
    expect(markup).not.toContain('title="Filter: Calendar, Needs reply"');
  });

  it("keeps the unfiltered Filter title in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(InboxFilterMenu, {
        filters: DEFAULT_INBOX_LIST_FILTERS,
        sort: "recent",
        layout: "classic",
        focusCounts: {},
        onChangeFilters: vi.fn(),
        onClearFilters: vi.fn(),
        onChangeSort: vi.fn(),
        onChangeLayout: vi.fn(),
        onReclassifyBacklog: vi.fn(),
      }),
    );
    expect(markup).toContain('title="Filtrar, ordenar y diseño"');
  });

  it("renders the task action notices and parameterized titles in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const link = { threadId: "t", taskId: "task-1", taskTitle: "Email: Hi", createdAt: 1 };
    const markup = renderToStaticMarkup(
      React.createElement(InboxTaskAction, {
        link,
        notice: { ...link, kind: "exists" as const },
        pending: false,
        onCreate: vi.fn(),
        onOpen: vi.fn(),
      }),
    );
    expect(markup).toContain("Este correo ya tiene una tarea");
    expect(markup).toContain("Abrir tarea");
    expect(markup).toContain('title="Abrir la tarea de este correo: Email: Hi"');
    expect(markup).not.toContain("This email already has a task");
  });

  it("renders the manual compose form in Spanish", () => {
    vi.mocked(useLanguage).mockReturnValue("es-ES");
    const markup = renderToStaticMarkup(
      React.createElement(InboxManualCompose, {
        initialDraft: {
          mode: "reply_all",
          to: "ana@example.com",
          cc: "",
          bcc: "",
          subject: "Re: Hola",
          body: "Gracias",
        },
        busy: false,
        onModeChange: vi.fn(),
        onClose: vi.fn(),
        onSend: vi.fn(),
      }),
    );
    expect(markup).toContain('lang="es-ES"');
    expect(markup).toContain('aria-label="Modo de redacción"');
    expect(markup).toContain(">Responder</button>");
    expect(markup).toContain(">Responder a todos</button>");
    expect(markup).toContain(">Reenviar</button>");
    expect(markup).toContain(">Para</span>");
    expect(markup).toContain(">Cc</span>");
    expect(markup).toContain(">CCO</span>");
    expect(markup).toContain(">Asunto</span>");
    expect(markup).toContain('placeholder="Escribe tu mensaje…"');
    expect(markup).toContain(">Cancelar</button>");
    expect(markup).toContain(">Enviar</button>");
    // User data keeps its origin.
    expect(markup).toContain('value="ana@example.com"');
    expect(markup).toContain('value="Re: Hola"');
    expect(markup).not.toContain('aria-label="Compose mode"');
    expect(markup).not.toContain("Write your message…");
  });
});
