import { meetsEmptyZoneCondition } from "./activation-condition.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { monsterEffectAllowsActivationLocation } from "../domain/monster-effect-location.js";
import { responseSourceAvailable } from "./responded-source.js";
import { isSameCardObject } from "../domain/card-object.js";
import { resolutionActionsOf, type ActivatedMonsterEffect, type CardDefinition } from "../domain/card.js";
import type { EffectMatcher } from "../domain/effect-matcher.js";
import { matchingDestructionCandidates } from "./effects/matching-destruction-eligibility.js";
import { matchesTopActivatedEffect, type BoundActivatedEffect } from "./activated-effect-binding.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../domain/state.js";

/** Count distinct field objects before the response pays costs. A later choice or
 * conditional action does not contribute another definite card. */
function countDestruction(cardsById: ReadonlyMap<number, CardDefinition>, state: PlayingGameState,
  responder: PlayerId, bound: BoundActivatedEffect) {
  if (!bound.member) return 0;
  const ids = new Set<string>();
  for (const action of resolutionActionsOf(bound.member)) {
    if (action.actionType !== "destroy" || action.requires || action.requiredTargetController ||
        action.requiredTargetPosition || action.requiredTargetStat) continue;
    const source = action.source;
    const cards = source.type === "matching"
      ? matchingDestructionCandidates({ cardsById }, state, action, bound.activatingPlayerId)
      : source.type === "target"
        ? bound.chain.continuation.targetsById.find(group => group.targetId === source.targetID)?.targets
        : undefined;
    for (const { card, zone, playerId } of cards ?? []) {
      if (playerId === responder && (zone === "monster_zone" || zone === "spell_trap_zone" || zone === "field_zone"))
        ids.add(card.instanceId);
    }
  }
  return ids.size;
}

export function matchesResponse(cardsById: ReadonlyMap<number, CardDefinition>, state: PlayingGameState,
  respondingPlayerId: PlayerId, matchers: readonly EffectMatcher[], source: CardInstance) {
  return matchesTopActivatedEffect(cardsById, state.chainLifecycle, respondingPlayerId,
    matchers, state.pendingSummon, source, bound => countDestruction(cardsById, state, respondingPlayerId, bound));
}

/**
 * Derives a condition-response quick effect's eligibility from the stable
 * activation declaration bound to the current top Chain Link.
 */
export function conditionResponseMonsterEffectEligible(
  cardsById: ReadonlyMap<number, CardDefinition>,
  state: PlayingGameState,
  respondingPlayerId: PlayerId,
  effect: ActivatedMonsterEffect,
  source: CardInstance,
): boolean {
  if (effect.activationType !== "quick" ||
      effect.activationEligibility.type !== "condition_response") return false;
  if (state.chainLifecycle?.status !== "chain_building") return false;
  const player = state.players[respondingPlayerId];
  if ("activationCondition" in effect && effect.activationCondition &&
      !meetsEmptyZoneCondition({ cardsById }, player, effect.activationCondition)) return false;
  const inHand = monsterEffectAllowsActivationLocation(effect, "hand") && source.ownerId === respondingPlayerId &&
    player.hand.some(card => isSameCardObject(card, source));
  const onField = monsterEffectAllowsActivationLocation(effect, "monster_zone") &&
    monsterSlots(player).some(card => card && card.position !== "face_down_defense" && isSameCardObject(card, source));
  if (!inHand && !onField) return false;

  if (!responseSourceAvailable(state, effect)) return false;
  return matchesResponse(cardsById, state, respondingPlayerId, effect.activationEligibility.matchers, source);
}
