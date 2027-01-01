import { trapSetTurnEligible } from "./trap-set-turn.js";
import { reservedByDepartedSource } from "./rules/return-banished-monsters.js";
import { pendulumEffectById } from "./pendulum-zone.js";
import { meetsActivationOaths } from "./activation-oaths.js";
import type { GameTimeline } from "../domain/timeline.js";
import { declaredNameForbidsEffect } from "./rules/continuous-influence.js";
import { hasNoOtherCardsInHandOrOnField } from "./activation-condition.js";
import { lacksCounterRequirements } from "./effects/counter-requirements.js";
import { matchingDestructionRequirementsAreMet } from "./effects/matching-destruction-eligibility.js";
import { massPositionFailure } from "./effects/mass-position-eligibility.js";
import { monsterEffectActivationProhibited } from "./rules/monster-activation-prohibition.js";
import { assertLifePointCosts } from "./effects/pay-life-points.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { enumerateMonsterEffectActivationSelections } from "./effects/monster-effect-selections.js";
import { monsterEffectAllowsActivationLocation, sourcePaymentZone } from "../domain/monster-effect-location.js";
import { isBattleEndTriggerEffect, isBattleDamageTimingEffect } from "../domain/battle-damage-trigger-contract.js";
import { historyEventAt, sameHistoryIdentity } from "./history-binding.js";
import { damageStepAllowsEffectActivation } from "./damage-effect-eligibility.js";
import { assertRevealSourceInHand } from "./effects/apply-effect-costs.js";
import { spellTrapCardActivationEffect, spellIndependentEffectById, isTriggerTrapEffect, isActivatedMonsterEffect, resolutionActionsOf, trapIndependentEffectById } from "../domain/card.js";
import { declaredMillRequirementsAreMet, declaredDrawRequirementsAreMet } from "./effects/draw-requirements.js";
import type { PlayingGameState } from "../domain/state.js";
import { isCardActivationResponse, type TriggerEligibility, type TriggerProcessingScope } from "../domain/trigger.js";
import { isSameCardObject } from "../domain/card-object.js";
import { resolutionChoiceRequirementsAreMet } from "./effects/card-selection.js";
import { GameRuleError } from "./errors.js";
import type { RuleContext } from "./rules/context.js";
import { assertEffectTurnUsageAvailable } from "./rules/effect-turn-usage.js";
import { liveTriggerEligibilities } from "./trigger-scope.js";
import { hasSpellTrapSelection } from "./available-actions/activation-selections.js";
import { optionalTriggerChainLimitAvailable } from "./rules/optional-trigger-chain-limit.js";

export function decisionTimeTriggerEligibilities(
  context: RuleContext,
  state: PlayingGameState,
  scope: TriggerProcessingScope,
  timeline?: GameTimeline,
): readonly TriggerEligibility[] {
  // No phase or summon can intervene between opening SEGOC and choosing its next member.
  const candidates = liveTriggerEligibilities(scope).map((entry): TriggerEligibility => {
    if (!timeline || scope.type !== "chain_sequence" || entry.sourceType !== "monster_effect" ||
        entry.sourceZone !== "monster_zone") return entry;
    const other = entry.controllerId === 0 ? 1 : 0;
    if (!monsterSlots(state.players[other]).some(card => card && card.position !== "face_down_defense" &&
        isSameCardObject(card, entry.sourceCard))) return entry;
    // Match the original summon once. Only its own monster's activation follows control.
    const event = historyEventAt(timeline, entry.matchedEvents[0]!);
    return (event.type === "monster_normal_summoned" || event.type === "monster_special_summoned") &&
      isSameCardObject(event.card, entry.sourceCard) ? { ...entry, controllerId: other } : entry;
  });
  return decisionTimeTriggerCandidates(context, state, candidates, timeline);
}

export function decisionTimeTriggerCandidates(
  context: RuleContext,
  state: PlayingGameState,
  candidates: readonly TriggerEligibility[],
  timeline?: GameTimeline,
): readonly TriggerEligibility[] {
  if (state.triggerTiming?.layer === "hidden_optional" && state.chainLifecycle?.status === "chain_building" &&
      state.chainLifecycle.chains.at(-1)?.spellSpeed === 3) return [];
  return candidates.filter((eligibility) => isCardActivationResponse(eligibility)
    ? declarationCardSourceIsLive(context, state, eligibility)
    : eligibility.sourceType === "spell_effect"
    ? spellTriggerIsActionable(context, state, eligibility)
    : eligibility.sourceType === "trap_effect"
    ? continuousTrapTriggerIsActionable(context, state, eligibility)
    : monsterTriggerIsActionable(context, state, eligibility, timeline));
}

export function continuousTrapTriggerIsActionable(
  context: RuleContext,
  state: PlayingGameState,
  eligibility: TriggerEligibility,
): boolean {
  if (eligibility.sourceType !== "trap_effect") return false;
  if (declaredNameForbidsEffect(context, state, eligibility.sourceCard.definitionId, eligibility.sourceZone)) return false;
  const player = state.players[eligibility.controllerId];
  const sources = eligibility.sourceZone === "spell_trap_zone" ? player.spellTrapZone
    : eligibility.sourceZone === "graveyard" ? player.graveyard
    : eligibility.sourceZone === "banished" ? player.banishedCards.map(({ card }) => card)
    : eligibility.sourceZone === "hand" ? player.hand : [];
  const source = sources.find((card) =>
    card !== null && isSameCardObject(card, eligibility.sourceCard)
  );
  if (source === undefined || source === null) return false;
  const definition = context.cardsById.get(source.definitionId);
  if (definition?.cardType !== "trap") return false;
  const effect = trapIndependentEffectById(definition, eligibility.effectId);
  if (effect === undefined || !isTriggerTrapEffect(effect)) return false;
  const actions = resolutionActionsOf(effect);
  if (actions.length === 1 && actions[0]?.actionType === "return_banished_by_source" &&
      !reservedByDepartedSource(state, source).size) return false;
  if (!damageStepAllowsEffectActivation(state, effect)) return false;
  const activationLocation = "activationLocation" in effect
    ? effect.activationLocation : "spell_trap_zone";
  if (activationLocation !== eligibility.sourceZone) return false;
  if (eligibility.sourceZone === "spell_trap_zone" &&
      (!("presentation" in source) || source.presentation !== "face_up" ||
       !("continuousCardActivation" in source) || source.continuousCardActivation !== "resolved" ||
       definition.trapType !== "continuous")) return false;
  const condition = "activationCondition" in effect ? effect.activationCondition : undefined;
  if (condition?.type === "controller_has_face_up_monster_with_card_field" &&
      !monsterSlots(player).some((monster) => {
        if (monster === null || monster.position === "face_down_defense") return false;
        const monsterDefinition = context.cardsById.get(monster.definitionId);
        return monsterDefinition?.cardType === "monster" &&
          (monsterDefinition.cardFields ?? []).includes(condition.fieldId);
      })) return false;
  try {
    assertLifePointCosts(player.lifePoints, effect.cost);
    assertEffectTurnUsageAvailable(state, source, definition, effect, eligibility.controllerId);
    if (effect.cost.some((action) => action.actionType === "reveal" && action.card.type === "effect_source")) {
      assertRevealSourceInHand(state, eligibility.controllerId, source);
    }
  } catch (error) {
    if (error instanceof GameRuleError) return false;
    throw error;
  }
  if (!hasSpellTrapSelection(context, state, eligibility.controllerId, effect, source, "activate_trap_effect")) return false;
  if (!eligibility.mandatory && lacksCounterRequirements(context, state, eligibility.controllerId, effect, source)) return false;
  if (!eligibility.mandatory && !matchingDestructionRequirementsAreMet(context, state, effect, eligibility.controllerId)) return false;
  if (!eligibility.mandatory && massPositionFailure(context, state, eligibility.controllerId, effect)) return false;
  if (!declaredMillRequirementsAreMet(state, effect, eligibility.controllerId)) return false;
  if (!effect.optional) return true;
  if (!declaredDrawRequirementsAreMet(state, effect, eligibility.controllerId)) return false;
  return resolutionChoiceRequirementsAreMet(context, state, eligibility.controllerId, { card: source }, effect);
}

export function monsterTriggerIsActionable(
  context: RuleContext,
  state: PlayingGameState,
  eligibility: TriggerEligibility,
  timeline?: GameTimeline,
): boolean {
  if (eligibility.sourceType !== "monster_effect" || monsterEffectActivationProhibited(context, state,
      eligibility.controllerId, eligibility.sourceCard, eligibility.sourceZone)) return false;
  const player = state.players[eligibility.controllerId];
  const candidates = eligibility.sourceZone === "monster_zone" ? monsterSlots(player)
    : eligibility.sourceZone === "spell_trap_zone" ? player.spellTrapZone
    : eligibility.sourceZone === "graveyard" ? player.graveyard
    : eligibility.sourceZone === "banished" ? player.banishedCards.filter(c => c.presentation === "face_up").map(c => c.card)
    : eligibility.sourceZone === "hand" ? player.hand : [];
  const source = candidates.find((card) => card !== null && isSameCardObject(card, eligibility.sourceCard));
  if (source === undefined || source === null) return false;
  if (eligibility.sourceZone === "monster_zone" && "position" in source && source.position === "face_down_defense") return false;
  if (eligibility.acquiredDefinitionId !== undefined &&
      (!("acquiredDefinitionId" in source) || source.acquiredDefinitionId !== eligibility.acquiredDefinitionId)) return false;
  const definition = context.cardsById.get(eligibility.acquiredDefinitionId ?? source.definitionId);
  if (definition?.cardType !== "monster" || !definition.monsterTraits.includes("effect")) return false;
  const effect = (definition.effects ?? []).find((candidate) => candidate.effectId === eligibility.effectId);
  if (effect === undefined || !isActivatedMonsterEffect(effect) || effect.activationType !== "trigger" ||
      !monsterEffectAllowsActivationLocation(effect, eligibility.sourceZone)) return false;
  if (timeline && "activationOaths" in effect && effect.activationOaths &&
      !meetsActivationOaths(context, { state, timeline }, eligibility.controllerId, effect.activationOaths)) return false;
  if ("activationAndResolutionCondition" in effect &&
      effect.activationAndResolutionCondition?.type === "no_other_cards_in_hand_or_on_field" &&
      !hasNoOtherCardsInHandOrOnField(player, source)) return false;
  // A multi-location trigger binds one current object in exactly one zone.
  if (effect.cost.some(cost => {
    const zone = sourcePaymentZone(cost, effect);
    return zone !== undefined && zone !== eligibility.sourceZone;
  })) return false;
  if (!damageStepAllowsEffectActivation(state, effect)) return false;
  if ((isBattleDamageTimingEffect(effect) || isBattleEndTriggerEffect(effect)) &&
      (eligibility.scopeId !== (state.triggerTiming?.scopeId ?? state.triggerScope?.scopeId) || eligibility.matchedEvents.length !== 1 ||
       state.triggerTiming !== undefined && !sameHistoryIdentity(eligibility.matchedEvents[0], state.triggerTiming.sourceEvent))) return false;
  if (!optionalTriggerChainLimitAvailable(
    context, state, eligibility.controllerId, effect,
  )) return false;
  try {
    assertLifePointCosts(player.lifePoints, effect.cost);
    assertEffectTurnUsageAvailable(state, source, definition, effect, eligibility.controllerId);
    if (effect.cost.some((action) => action.actionType === "reveal" && action.card.type === "effect_source")) {
      assertRevealSourceInHand(state, eligibility.controllerId, source);
    }
  } catch (error) {
    if (error instanceof GameRuleError) return false;
    throw error;
  }
  // Trigger windows and submission must see the same payments, targets and
  // required choices. Keep the trigger-specific deck minima below.
  if (!enumerateMonsterEffectActivationSelections(context, state, eligibility.controllerId, effect, source, eligibility).length)
    return false;
  return resolutionActionsOf(effect).every((action) => {
    if (action.actionType === "send_to_grave" && action.source.type === "deck_top" &&
        action.source.player.type === "relative_player") {
      // A mandatory mill sends what remains. Its count is not an activation requirement.
      if (eligibility.mandatory) return true;
      const affectedPlayerId = action.source.player.relativePlayer === "self"
        ? eligibility.controllerId : eligibility.controllerId === 0 ? 1 : 0;
      return state.players[affectedPlayerId].deck.length >= action.source.count;
    }
    // Selection bounds constrain resolution, even when no choice is currently possible.
    if (action.actionType !== "selection" || eligibility.mandatory) return true;
    if (action.selection.type === "choose_number") {
      if (action.selection.maximumBound === undefined) return true;
      const playerId = action.selection.maximumBound.relativePlayer === "self"
        ? eligibility.controllerId : eligibility.controllerId === 0 ? 1 : 0;
      return Math.min(action.selection.maximum, state.players[playerId].deck.length) >=
        action.selection.minimum;
    }
    if (action.selection.type === "choose_player") {
      const minimumDeckCount = action.selection.condition.count;
      return action.selection.relativePlayers.some(
      (relativePlayer) => {
        const playerId = relativePlayer === "self" ? eligibility.controllerId
          : eligibility.controllerId === 0 ? 1 : 0;
        return state.players[playerId].deck.length >= minimumDeckCount;
      });
    }
    return true;
  });
}

export function spellTriggerIsActionable(
  context: RuleContext,
  state: PlayingGameState,
  eligibility: TriggerEligibility,
): boolean {
  if (eligibility.sourceType !== "spell_effect") return false;
  if (declaredNameForbidsEffect(context, state, eligibility.sourceCard.definitionId, eligibility.sourceZone)) return false;
  const player = state.players[eligibility.controllerId];
  const sources = eligibility.sourceZone === "spell_trap_zone" ? player.spellTrapZone
    : eligibility.sourceZone === "graveyard" ? player.graveyard : [];
  const source = sources.find(card => card !== null && isSameCardObject(card, eligibility.sourceCard));
  if (!source || source.definitionId !== eligibility.sourceCard.definitionId ||
      source.ownerId !== eligibility.sourceCard.ownerId) return false;
  const definition = context.cardsById.get(source.definitionId);
  if (!definition) return false;
  const effect = definition.cardType === "spell" ? spellIndependentEffectById(definition, eligibility.effectId)
    : pendulumEffectById(definition, eligibility.effectId);
  if (effect?.activationType !== "trigger" || !damageStepAllowsEffectActivation(state, effect)) return false;
  if (eligibility.sourceZone === "graveyard") {
    if (source.ownerId !== eligibility.controllerId ||
        !("activationLocation" in effect) || effect.activationLocation !== "graveyard") return false;
  } else if (definition.cardType === "monster") {
    if (!("presentation" in source) || source.presentation !== "face_up" ||
        !("pendulumZone" in source) || source.pendulumZone !== "resolved") return false;
  } else if (definition.cardType !== "spell" || definition.spellType !== "continuous" || !("presentation" in source) ||
      source.presentation !== "face_up" || !("continuousCardActivation" in source) ||
      source.continuousCardActivation !== "resolved") return false;
  const condition = "activationCondition" in effect ? effect.activationCondition : undefined;
  if (condition?.type === "controller_has_face_up_monster_with_card_field") {
    const conditionMet = monsterSlots(player).some((monster) => {
      if (monster === null || monster.position === "face_down_defense") return false;
      const monsterDefinition = context.cardsById.get(monster.definitionId);
      return monsterDefinition?.cardType === "monster" &&
        (monsterDefinition.cardFields ?? []).includes(condition.fieldId);
    });
    if (!conditionMet) return false;
  }
  try {
    assertLifePointCosts(player.lifePoints, effect.cost);
    assertEffectTurnUsageAvailable(state, source, definition, effect, eligibility.controllerId);
    if (effect.cost.some((action) => action.actionType === "reveal" && action.card.type === "effect_source")) {
      assertRevealSourceInHand(state, eligibility.controllerId, source);
    }
  } catch (error) {
    if (error instanceof GameRuleError) return false;
    throw error;
  }
  if (!declaredMillRequirementsAreMet(state, effect, eligibility.controllerId)) return false;
  if (!eligibility.mandatory && lacksCounterRequirements(context, state, eligibility.controllerId, effect, source)) return false;
  if (!eligibility.mandatory && !matchingDestructionRequirementsAreMet(context, state, effect, eligibility.controllerId)) return false;
  if (!eligibility.mandatory && massPositionFailure(context, state, eligibility.controllerId, effect)) return false;
  if (effect.optional) {
    if (!declaredDrawRequirementsAreMet(state, effect, eligibility.controllerId)) return false;
    if (!resolutionChoiceRequirementsAreMet(context, state, eligibility.controllerId,
        { card: source, summonedMonster: eligibility.summonedMonster }, effect)) return false;
  }
  return hasSpellTrapSelection(context, state, eligibility.controllerId, effect, source, "activate_spell_effect");
}

export function declarationCardSourceIsLive(context: RuleContext, state: PlayingGameState,
  eligibility: TriggerEligibility): boolean {
  if (eligibility.sourceType === "spell_card_activation") {
    const player = state.players[eligibility.controllerId];
    const cards = eligibility.sourceZone === "hand" ? player.hand : player.spellTrapZone;
    return eligibility.continuity === "continuous" && cards.some(card => card && isSameCardObject(card, eligibility.sourceCard) &&
      (!("presentation" in card) || card.presentation === "face_down" && card.setAtTurnNumber !== undefined &&
        card.setAtTurnNumber < state.turnNumber));
  }
  if (eligibility.sourceType !== "trap_card_activation" || eligibility.continuity !== "continuous") return false;
  const source = state.players[eligibility.controllerId].spellTrapZone.find(card =>
    card !== null && isSameCardObject(card, eligibility.sourceCard));
  if (!source || source.presentation !== "face_down") return false;
  const definition = context.cardsById.get(source.definitionId);
  if (definition?.cardType !== "trap" || definition.trapType !== "normal" ||
      !trapSetTurnEligible(definition, source.setAtTurnNumber, state.turnNumber)) return false;
  const effect = spellTrapCardActivationEffect(definition.effects);
  return damageStepAllowsEffectActivation(state, effect) && effect?.effectId === eligibility.effectId && "activationEligibility" in effect &&
    (effect.activationEligibility?.type === "event_response" || effect.activationEligibility?.type === "summon_success");
}
