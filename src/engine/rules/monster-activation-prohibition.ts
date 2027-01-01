import { locateMonsterObject } from "../../domain/monster-zones.js";
import type { CardInstance, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "./context.js";
import type { TriggerEligibility } from "../../domain/trigger.js";
import { activeMonsterSources, declaredNameForbidsEffect, hasContinuousInfluence } from "./continuous-influence.js";

export function monsterEffectActivationProhibited(
  context: RuleContext, state: PlayingGameState, playerId: 0 | 1, source: CardInstance,
  sourceZone: TriggerEligibility["sourceZone"],
): boolean {
  const { definitionId } = source;
  if (sourceZone === "monster_zone" &&
      locateMonsterObject(state.players, source)?.monster.temporaryControl?.restrictions?.cannotActivateEffects) return true;
  if (declaredNameForbidsEffect(context, state, definitionId, sourceZone)) return true;
  if (state.players[playerId].currentInfluences.some(({ operation }) =>
    operation.type === "prohibit_activation" && operation.cardType === "monster" ||
    operation.type === "prohibit_added_card_effect_activation" && operation.definitionIds.includes(definitionId))) return true;
  if (Object.values(state.players).some(player => hasContinuousInfluence(context, state, player.id,
    op => op.type === "prohibit_monster_effect_activation" &&
      (op.fromZones === "all" || op.fromZones.some(zone => zone === sourceZone))))) return true;
  for (const controllerId of [0, 1] as const) {
    for (const { definition } of activeMonsterSources(context, state, controllerId)) {
      if (definition.prohibitBothMonsterEffectActivations) return true;
    }
  }
  return false;
}
