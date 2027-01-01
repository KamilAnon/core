import type { ActivationOath } from "../domain/activation-oath.js";
import type { PlayingDuelState } from "../domain/duel-state.js";
import type { PlayerId } from "../domain/state.js";
import type { RuleContext } from "./rules/context.js";
import { evaluateSpecialSummonHistoryQuery } from "./special-summon-history-query.js";
/** Prior exclusion and future prohibition consume the same formal operation. */
export function meetsActivationOaths(context: RuleContext, duel: Pick<PlayingDuelState, "state" | "timeline">, playerId: PlayerId,
  oaths: readonly ActivationOath[]): boolean {
  const { turnNumber } = duel.state;
  return oaths.every(({ operation }) => {
    if (operation.type === "prohibit_pendulum_summon") {
      return !duel.timeline.timingPoints.some(point => point.eventGroups.some(group => group.events.some(event =>
        event.type === "monster_special_summoned" && event.playerId === playerId &&
        event.procedureTurnNumber === turnNumber && "inputType" in event.cause && event.cause.inputType === "pendulum_summon")));
    }
    if (operation.type === "restrict_attack_to_field") {
      return !duel.timeline.timingPoints.some(point => point.eventGroups.some(group => group.events.some(event =>
        event.type === "attack_declared" && event.turnNumber === turnNumber && event.playerId === playerId &&
        !context.cardsById.get(event.attacker.definitionId)?.cardFields?.includes(operation.fieldId))));
    }
    if (operation.type === "prohibit_battle_phase") {
      return !duel.timeline.timingPoints.some(point => point.eventGroups.some(group => group.events.some(event =>
        event.type === "battle_step_started" && event.step === "start" &&
        event.turnNumber === turnNumber && event.turnPlayerId === playerId)));
    }
    return evaluateSpecialSummonHistoryQuery(context, duel.timeline, {
      performingPlayerId: playerId, turnNumber, fromZones: operation.fromZones, aggregate: "not_exists",
    }).value;
  });
}
