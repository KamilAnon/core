import type { PlayingGameState } from "../../domain/state.js";
import type { ActivationContext } from "../../domain/timeline.js";

export function freezeActivationContext(state: PlayingGameState): ActivationContext {
  return { turnNumber: state.turnNumber, phase: state.phase, turnPlayerId: state.activePlayerId,
    ...(state.battleStep === undefined ? {} : { battleStep: state.battleStep }),
    ...(state.battleContinuation === undefined ? {} : { damageTiming: state.battleContinuation.timing }) };
}

/** An accepted battle activation cancels one ending attempt at its own boundary. */
export function cancelBattleProgression(
  state: PlayingGameState, cause: import("../../domain/timeline.js").EventCause,
): readonly import("../../domain/timeline.js").EventGroupDraft[] {
  const progression = state.pendingProgression ?? state.mandatoryPhaseActionWindow?.progression;
  if (state.phase !== "battle" || progression === undefined || progression === null ||
      state.chainLifecycle?.status === "chain_building") return [];
  return [{ events: [{ type: "progression_cancelled", cause, progression,
    battleStep: state.battleStep!, reason: "action_activated" }] }];
}
