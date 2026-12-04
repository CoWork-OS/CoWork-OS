import type { InputRequest, RequestUserInputQuestion } from "./types";

/**
 * The "add a secret" card: a task's input request asking the person for an API key or token
 * the task needs, for the hosts it names. The secret never travels with the card's answer:
 * the card saves it straight to the protected vault, and the main process settles the card
 * when that request is fulfilled. A person can also decline it ("Not now").
 */
export const PROTECTED_CREDENTIAL_QUESTION_ID = "protected_credential";
export const PROTECTED_CREDENTIAL_SAVED_OPTION = "Saved";
export const PROTECTED_CREDENTIAL_DECLINE_OPTION = "Not now";

export interface ProtectedCredentialCardTarget {
  /** The vault's credential request the card fulfils. */
  requestId: string;
  name: string;
  /** The only hosts the secret may be sent to. */
  destinations: string[];
}

const MAX_NAME = 80;

/** Text the agent chose, made safe to show: no control or formatting characters (bidi). */
function shownText(value: string, max: number): string {
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function buildProtectedCredentialQuestion(
  target: ProtectedCredentialCardTarget,
): RequestUserInputQuestion & { credential: ProtectedCredentialCardTarget } {
  // Only the name and the hosts are shown: no other text the agent wrote reaches the card.
  // The hosts lead: they decide where the secret can go, whatever the name says.
  const name = shownText(target.name, MAX_NAME) || "Secret";
  const destinations = target.destinations.slice(0, 20).map((host) => shownText(host, 253));
  return {
    id: PROTECTED_CREDENTIAL_QUESTION_ID,
    header: "Secret",
    question: `Add a secret for ${destinations.join(", ")}?`,
    options: [
      {
        label: PROTECTED_CREDENTIAL_SAVED_OPTION,
        description: `Continues once ${name} is saved.`,
      },
      {
        label: PROTECTED_CREDENTIAL_DECLINE_OPTION,
        description: `The task goes on without ${name}.`,
      },
    ],
    credential: {
      requestId: target.requestId,
      name,
      destinations,
    },
  };
}

function isTarget(value: unknown): value is ProtectedCredentialCardTarget {
  const target = value as Partial<ProtectedCredentialCardTarget> | null;
  return (
    !!target &&
    typeof target.requestId === "string" &&
    typeof target.name === "string" &&
    Array.isArray(target.destinations) &&
    target.destinations.length > 0 &&
    target.destinations.every((host) => typeof host === "string")
  );
}

/** The secret a card asks for, or null when the request is not one. */
export function readProtectedCredentialTarget(
  request: Pick<InputRequest, "questions"> | null | undefined,
): ProtectedCredentialCardTarget | null {
  const question = request?.questions?.find(
    (entry) => entry.id === PROTECTED_CREDENTIAL_QUESTION_ID,
  );
  const target = (question as { credential?: unknown } | undefined)?.credential;
  return isTarget(target) ? target : null;
}

export function isProtectedCredentialInputRequest(
  request: Pick<InputRequest, "questions"> | null | undefined,
): boolean {
  return readProtectedCredentialTarget(request) !== null;
}
