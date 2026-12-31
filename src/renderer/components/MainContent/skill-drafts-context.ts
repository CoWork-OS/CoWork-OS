import { createContext } from "react";
import type { SkillDraftsState } from "../../hooks/useSkillDrafts";

/**
 * What the transcript's skill draft cards read. A context, not row props: transcript rows are
 * cached by their event signature, and a card must still follow its draft's status.
 */
export const SkillDraftsContext = createContext<SkillDraftsState | null>(null);
