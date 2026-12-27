import { describe, expect, it } from "vitest";
import { localizeFollowUpGuidance, localizeOutcomeLabel } from "../outcome-copy";

const OUTCOME_LABELS: Array<[english: string, spanish: string]> = [
  ["Stopping", "Deteniendo"],
  ["Cancelled", "Cancelada"],
  ["Failed", "Fallida"],
  ["Interrupted", "Interrumpida"],
  ["Needs attention", "Necesita atención"],
  ["Verifying", "Verificando"],
  ["Waiting", "En espera"],
  ["In progress", "En curso"],
  ["Verification failed", "Verificación fallida"],
  ["Verification unavailable", "Verificación no disponible"],
  ["Partly done", "Parcialmente completada"],
  ["Completed", "Completada"],
  ["Unverified", "Sin verificar"],
  ["Unknown outcome", "Resultado desconocido"],
];

const FOLLOW_UPS: Array<[english: string, spanish: string]> = [
  [
    "Review this older result before relying on it.",
    "Revisa este resultado antiguo antes de fiarte de él.",
  ],
  [
    "Check whether the change took effect before trying again.",
    "Comprueba si el cambio surtió efecto antes de intentarlo de nuevo.",
  ],
  ["Review the evidence and retry verification.", "Revisa las pruebas y repite la verificación."],
  ["Review the last step before resuming.", "Revisa el último paso antes de reanudar."],
  ["Review the pending approval.", "Revisa la aprobación pendiente."],
  ["Respond in the task to continue.", "Responde en la tarea para continuar."],
  [
    "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
    "Se registró un cambio antes de que se detuviera la tarea. Revísalo y envía un seguimiento para el trabajo restante.",
  ],
  [
    "The approval is closed. Review the request before starting again.",
    "La aprobación está cerrada. Revisa la solicitud antes de empezar de nuevo.",
  ],
  ["Review what happened before continuing.", "Revisa lo que pasó antes de continuar."],
  [
    "Review the model's response before continuing.",
    "Revisa la respuesta del modelo antes de continuar.",
  ],
  [
    "The model returned no answer. Check the last step.",
    "El modelo no devolvió ninguna respuesta. Revisa el último paso.",
  ],
  [
    "The model returned an invalid answer. Review the last step.",
    "El modelo devolvió una respuesta no válida. Revisa el último paso.",
  ],
  [
    "The provider connection failed. Check the last step before retrying.",
    "Falló la conexión con el proveedor. Revisa el último paso antes de reintentar.",
  ],
  [
    "The required change was not confirmed. Check the target before retrying.",
    "No se confirmó el cambio obligatorio. Revisa el destino antes de reintentar.",
  ],
  [
    "The run reached its limit. Review the available work before continuing.",
    "La ejecución llegó a su límite. Revisa el trabajo disponible antes de continuar.",
  ],
  [
    "Check the model provider's usage limit before retrying.",
    "Comprueba el límite de uso del proveedor del modelo antes de reintentar.",
  ],
  [
    "Check the unavailable dependency before retrying.",
    "Revisa la dependencia no disponible antes de reintentar.",
  ],
  ["Review the missing requirements.", "Revisa los requisitos que faltan."],
  [
    "Review the outstanding verification checks.",
    "Revisa las comprobaciones de verificación pendientes.",
  ],
  [
    "Review the available work and remaining steps.",
    "Revisa el trabajo disponible y los pasos restantes.",
  ],
  ["Review the task for details.", "Revisa la tarea para ver los detalles."],
];

describe("localizeOutcomeLabel", () => {
  it.each(OUTCOME_LABELS)(
    "keeps %s verbatim in English and translates it to es-ES",
    (english, spanish) => {
      expect(localizeOutcomeLabel("en", english)).toBe(english);
      expect(localizeOutcomeLabel("es-ES", english)).toBe(spanish);
    },
  );

  it("passes unmapped labels through unchanged in every language", () => {
    expect(localizeOutcomeLabel("es-ES", "A brand new outcome")).toBe("A brand new outcome");
    expect(localizeOutcomeLabel("en", "A brand new outcome")).toBe("A brand new outcome");
  });

  it.each(["constructor", "toString", "hasOwnProperty"])(
    "passes the inherited Object.prototype name %s through literally in both languages",
    (name) => {
      expect(localizeOutcomeLabel("en", name)).toBe(name);
      expect(localizeOutcomeLabel("es-ES", name)).toBe(name);
      expect(localizeFollowUpGuidance("en", name)).toBe(name);
      expect(localizeFollowUpGuidance("es-ES", name)).toBe(name);
    },
  );
});

describe("localizeFollowUpGuidance", () => {
  it.each(FOLLOW_UPS)(
    "keeps the English guidance verbatim and translates it",
    (english, spanish) => {
      expect(localizeFollowUpGuidance("en", english)).toBe(english);
      expect(localizeFollowUpGuidance("es-ES", english)).toBe(spanish);
    },
  );

  it("passes empty and unmapped guidance through unchanged", () => {
    expect(localizeFollowUpGuidance("es-ES", "")).toBe("");
    expect(localizeFollowUpGuidance("es-ES", "Brand new guidance.")).toBe("Brand new guidance.");
  });
});
