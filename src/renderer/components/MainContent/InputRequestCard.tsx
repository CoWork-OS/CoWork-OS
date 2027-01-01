import { Suspense, type ReactNode } from "react";
import { isConnectorConnectInputRequest } from "../../../shared/connector-connect";
import { isPactAuthorizationInputRequest } from "../../../shared/pact";
import { isProtectedCredentialInputRequest } from "../../../shared/protected-credential-card";
import type { InputRequest } from "../../../shared/types";
import { preloadableLazy } from "../../utils/preloadable-lazy";
import { ConnectorConnectCard } from "./ConnectorConnectCard";
import { ProtectedCredentialCard } from "./ProtectedCredentialCard";
import type { CardKeys, InputRequestAnswers } from "./structured-input-flow";

const StructuredInputPromptCard = preloadableLazy(() =>
  import("./StructuredInputPromptCard").then((module) => module.StructuredInputPromptCard),
);
const PactAuthorizationCard = preloadableLazy(() =>
  import("./PactAuthorizationCard").then((module) => module.PactAuthorizationCard),
);

/** Loads the cards that open above the composer, so the first one is drawn at once. */
export function preloadPromptCards(): Promise<unknown> {
  return Promise.all([StructuredInputPromptCard.preload(), PactAuthorizationCard.preload()]);
}

interface InputRequestCardProps {
  request: InputRequest;
  onSubmit: (answers: InputRequestAnswers) => void;
  onDismiss: () => void;
  /** Opens Settings at the integrations, for a sign-in that can't start on the card. */
  onOpenIntegrations?: () => void;
  keys?: CardKeys;
}

/** What a session asks the person, with the card its kind needs. */
export function InputRequestCard({
  request,
  onSubmit,
  onDismiss,
  onOpenIntegrations,
  keys,
}: InputRequestCardProps) {
  // A secret the task needs: saving it to the vault answers the card.
  if (isProtectedCredentialInputRequest(request)) {
    return <ProtectedCredentialCard request={request} onDecline={onDismiss} />;
  }
  // An integration sign-in: the integration connecting answers it, so the card only starts the
  // sign-in, opens Settings or declines.
  if (isConnectorConnectInputRequest(request)) {
    return (
      <ConnectorConnectCard
        request={request}
        onDecline={onDismiss}
        onOpenSettings={onOpenIntegrations}
      />
    );
  }
  // A business sign-in is answered on the business's own page; the card can only open that page
  // or cancel.
  if (isPactAuthorizationInputRequest(request)) {
    return (
      <WhileLoading>
        <PactAuthorizationCard request={request} onCancel={onDismiss} />
      </WhileLoading>
    );
  }
  return (
    <WhileLoading>
      <StructuredInputPromptCard
        request={request}
        onSubmit={onSubmit}
        onDismiss={onDismiss}
        keys={keys}
      />
    </WhileLoading>
  );
}

function WhileLoading({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="input-request-card" role="status">
          Loading questions…
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
