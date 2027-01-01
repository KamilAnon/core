import type { TrapCardDefinition } from "../domain/card.js";

/** Keep possible responses live. The condition itself is evaluated at activation. */
export function trapSetTurnEligible(definition: TrapCardDefinition, setTurn: number | undefined, turn: number) {
  return setTurn !== undefined && (setTurn < turn || (setTurn === turn &&
    definition.trapType === "normal" && definition.setTurnActivationCondition !== undefined));
}
