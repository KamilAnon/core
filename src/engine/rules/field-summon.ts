import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { RuleContext } from "./context.js";
import type { PlayingGameState } from "../../domain/state.js";
import { activeContinuousSources } from "./continuous-influence.js";
import { phaseAllows } from "./phase-capabilities.js";

/** Open rule procedures are independent of the normal summon allowance. */
export function canStartFieldSummon(state: PlayingGameState, playerId = state.activePlayerId) {
  return playerId === state.activePlayerId && state.priorityPlayerId === playerId && phaseAllows(state.phase, "summon") &&
    state.pendingProgression === null && state.phaseLifecycle !== "automatic" && !state.mandatoryPhaseActionWindow &&
    !state.quickTiming && !state.triggerScope && !state.triggerTiming && (!state.chainLifecycle || state.chainLifecycle.status === "idle") &&
    !state.pendingEffectResolution && !state.handAdjustment && !state.attackContext && !state.battleContinuation;
}

// A suppressor paid in this group cannot keep a trap from redirecting its own departure.
export function fieldPaymentRedirect(context: RuleContext, state: PlayingGameState) {
  let trapRedirect = false;
  const suppressors: CardObjectId[] = [];
  for (const id of [0, 1] as const) {
    for (const { source, definition } of activeContinuousSources(context, state, id)) {
      for (const effect of definition.effects ?? []) {
        if (!("influence" in effect)) continue;
        if (effect.influence.type === "banish_instead_of_field_payment_to_grave") {
          if (definition.cardType !== "trap") return () => true;
          trapRedirect = true;
        }
        if (effect.influence.type === "negate_trap_field_payment_redirects") suppressors.push(source);
      }
    }
  }
  return (group: readonly { id: CardObjectId }[]) => trapRedirect &&
    !suppressors.some(source => !group.some(m => isSameCardObject(source, m.id)));
}
