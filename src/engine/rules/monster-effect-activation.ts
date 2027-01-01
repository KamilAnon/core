import { canRedirectTarget } from "../effects/redirect-target.js";
import { hasDifferentNameMember } from "./field-member.js";
import { currentMonsterAttributes, hasNegatedFieldMonster } from "./continuous-influence.js";
import { currentLevel, leveledMonster } from "../materials/level.js";
import { statAmount } from "../../domain/monster-stat.js";
import { isSameCardObject, cardObjectIdOf } from "../../domain/card-object.js";
import { getSynchroSolutions } from "./synchro-summon.js";
import { isPendingFlip, matchesAttempt, waitingForSummonResponse } from "./summon-eligibility.js";
import { massPositionFailure } from "../effects/mass-position-eligibility.js";
import { monsterEffectActivationProhibited } from "./monster-activation-prohibition.js";
import { monsterAt, monsterSlots } from "../../domain/monster-zones.js";
import { assertLifePointCosts } from "../effects/pay-life-points.js";
import { selfPositionActivationRequirementsAreMet } from "../effects/set-battle-position.js";
import { monsterEffectAllowsActivationLocation } from "../../domain/monster-effect-location.js";
import { monsterDrawActivationRequirementsAreMet } from "../effects/draw-requirements.js";
import { monsterTriggerIsActionable } from "../trigger-eligibility.js";
import { ownCombatant } from "../battle-participant.js";
import { freezeCurrentDamageCombatants } from "./damage-responsibilities.js";
import { getSpecialSummonEligibility } from "../effects/special-summon.js";
import { damageStepAllowsEffectActivation } from "../damage-effect-eligibility.js";
import { assertRevealSourceInHand } from "../effects/apply-effect-costs.js";
import { optionalTriggerChainLimitAvailable } from "./optional-trigger-chain-limit.js";
import { isActivatedMonsterEffect, isPhaseTriggerMonsterEffect, type MonsterCardDefinition, type ActivatedMonsterEffect } from "../../domain/card.js";
import type { ActivateMonsterEffectInput } from "../../domain/input.js";
import { getOpponentPlayerId, type CardInstance, type PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "./context.js";
import { phaseAllows } from "./phase-capabilities.js";
import { hasOnlyZeroLifePointActions } from "../effects/life-point-amount.js";
import { assertEffectTurnUsageAvailable } from "./effect-turn-usage.js";
import { conditionResponseMonsterEffectEligible } from "../condition-response.js";
import { phaseTriggerActivationEligible } from "../phase-trigger-eligibility.js";

export interface ValidatedMonsterEffectActivation {
  readonly player: PlayingGameState["players"][0];
  readonly source: CardInstance;
  readonly sourceZone: "spell_trap_zone" | "hand" | "monster_zone" | "graveyard" | "banished";
  readonly definition: MonsterCardDefinition;
  readonly effect: ActivatedMonsterEffect;
  readonly zoneIndex: number;
}

export function validateMonsterEffectActivation(
  context: RuleContext,
  state: PlayingGameState,
  input: ActivateMonsterEffectInput,
): ValidatedMonsterEffectActivation {
  if (input.playerId !== state.priorityPlayerId) {
    throw new GameRuleError("NOT_ACTIVE_PLAYER", `Player ${input.playerId} does not hold priority`);
  }
  const player = state.players[input.playerId];
  const fieldIndex = monsterSlots(player).findIndex((card) => card?.instanceId === input.monsterId);
  const handIndex = player.hand.findIndex((card) => card.instanceId === input.monsterId);
  const graveyardIndex = player.graveyard.findIndex((card) => card.instanceId === input.monsterId);
  const banishedIndex = player.banishedCards.findIndex(c => c.presentation === "face_up" && c.card.instanceId === input.monsterId);
  const equipIndex = player.spellTrapZone.findIndex(card => card?.presentation === "face_up" && card.instanceId === input.monsterId);
  const sourceZone = equipIndex >= 0 ? "spell_trap_zone" as const : fieldIndex >= 0 ? "monster_zone" as const
    : handIndex >= 0 ? "hand" as const : banishedIndex >= 0 ? "banished" as const : "graveyard" as const;
  const zoneIndex = equipIndex >= 0 ? equipIndex : fieldIndex >= 0 ? fieldIndex : handIndex >= 0 ? handIndex : banishedIndex >= 0 ? banishedIndex : graveyardIndex;
  const source = equipIndex >= 0 ? player.spellTrapZone[equipIndex] : fieldIndex >= 0 ? monsterAt(player, fieldIndex)
    : handIndex >= 0 ? player.hand[handIndex] : banishedIndex >= 0 ? player.banishedCards[banishedIndex]?.card : player.graveyard[graveyardIndex];
  if (source === undefined || source === null || zoneIndex < 0) {
    throw new GameRuleError("MONSTER_EFFECT_SOURCE_NOT_CONTROLLED", `Monster effect source is unavailable: ${input.monsterId}`);
  }
  if (isPendingFlip(state, source))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Monster effects wait for Flip Summon success");
  if (input.acquiredDefinitionId !== undefined && (sourceZone !== "monster_zone" ||
      monsterAt(player, fieldIndex)?.acquiredDefinitionId !== input.acquiredDefinitionId ||
      input.acquiredDefinitionId === source.definitionId))
    throw new GameRuleError("UNKNOWN_MONSTER_EFFECT", "This monster has not acquired the selected effect");
  const definition = effectMonsterDefinition(context, input.acquiredDefinitionId ?? source.definitionId);
  const effect = (definition.effects ?? []).find((candidate) => candidate.effectId === input.effectId);
  if (effect === undefined || !isActivatedMonsterEffect(effect)) {
    throw new GameRuleError("UNKNOWN_MONSTER_EFFECT", `Monster ${source.definitionId} has no effect ${input.effectId}`);
  }
  if (input.effectIdentity && (!("effectIdentity" in effect) ||
      effect.effectIdentity?.printedEffectId !== input.effectIdentity.printedEffectId ||
      effect.effectIdentity.declaredCardType !== input.effectIdentity.declaredCardType)) {
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Declaration does not match the selected effect");
  }
  if (sourceZone === "spell_trap_zone" && (!("equippedByEffectId" in effect) ||
      !state.equipRelations?.some(r => isSameCardObject(r.source, source) && r.sourceEffectId === effect.equippedByEffectId))) {
    throw new GameRuleError("MONSTER_EFFECT_SOURCE_NOT_CONTROLLED", "The declared self-equipment is not active");
  }
  if (state.chainLifecycle?.status === "chain_building" &&
      state.chainLifecycle.chains.at(-1)!.spellSpeed === 3) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Monster effects cannot respond to Spell Speed 3");
  }
  if (monsterEffectActivationProhibited(context, state, input.playerId, source, sourceZone)) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "An effect prohibits this monster effect activation");
  }
  if (!damageStepAllowsEffectActivation(state, effect)) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Effect is not permitted in the Damage Step");
  }
  if (state.attackContext !== undefined && state.triggerTiming === undefined && effect.activationType !== "quick")
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "A pending attack only allows fast effects outside SEGOC");
  if (state.triggerTiming !== undefined && effect.activationType !== "trigger" &&
      (state.triggerTiming.layer !== "hidden_optional" || effect.activationType !== "quick" ||
       state.triggerTiming.pendingTriggerSelection !== undefined)) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only selected triggers or SEGOC 7 quick effects are allowed");
  }
  if (waitingForSummonResponse(state) && !("summonNegation" in effect))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only a Summon response can start this Chain");
  if (effect.activationType === "ignition") {
    if (state.pendingEffectResolution !== undefined || state.chainLifecycle?.status === "chain_resolving") {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Ignition effects cannot interrupt resolution");
    }
    if (!monsterEffectAllowsActivationLocation(effect, sourceZone) || input.playerId !== state.activePlayerId) {
      throw new GameRuleError("MONSTER_EFFECT_SOURCE_NOT_CONTROLLED", "Ignition effect source must be in its declared location for the turn player");
    }
    const condition = "activationCondition" in effect ? effect.activationCondition : undefined;
    if (condition?.type === "own_monsters_all_members" && monsterSlots(player).some(member =>
        member && (member.position === "face_down_defense" ||
          !context.cardsById.get(member.definitionId)?.cardFields?.includes(condition.fieldId)))) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Each controlled monster must be a face-up member");
    }
    if (condition?.type === "self_attacked_this_turn" &&
        !state.damageStepAttackersThisTurn?.some(attacker => isSameCardObject(attacker, source))) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "This monster has not attacked this turn");
    }
    if (condition?.type === "controller_has_different_name_member" &&
        !hasDifferentNameMember(context, player, definition.id, condition.fieldId)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A face-up member with a different name is required");
    }
    if (condition?.type === "controller_has_other_member" && !monsterSlots(player).some(member =>
        member && member.position !== "face_down_defense" && member.instanceId !== source.instanceId &&
        context.cardsById.get(member.definitionId)?.cardFields?.includes(condition.fieldId))) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Another face-up member is required");
    }
    if (condition?.type === "own_face_up_monster_exists" && !monsterSlots(player).some(card => {
      if (!card || card.position === "face_down_defense") return false;
      const monster = leveledMonster(context, card);
      return monster !== undefined && currentLevel(card, monster.level) <= condition.maxLevel &&
        currentMonsterAttributes(context, state, input.playerId, card, monster).includes(condition.attribute);
    })) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A face-up monster matching both Attribute and Level is required");
    }
    if ("prohibitSelfAttackThisTurn" in effect && effect.prohibitSelfAttackThisTurn &&
        state.attackedMonsterIds.includes(source.instanceId)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "This monster already declared an attack this turn");
    }
    if ("mainPhase" in effect && effect.mainPhase && effect.mainPhase !== state.phase)
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Ignition effect requires its specified Main Phase");
    if (!phaseAllows(state.phase, "ignition_effect")) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Ignition effects require the turn player's Main Phase");
    }
    if (sourceZone === "monster_zone" && "position" in source && source.position === "face_down_defense") {
      throw new GameRuleError("FACE_DOWN_MONSTER_EFFECT_FORBIDDEN", "A face-down monster cannot activate an ignition effect");
    }
  } else if (effect.activationType === "quick") {
    const eligible = "summonNegation" in effect
      ? state.pendingSummon && waitingForSummonResponse(state) && sourceZone === "monster_zone" &&
        "position" in source && source.position !== "face_down_defense" &&
        matchesAttempt(context, effect.summonNegation, state.pendingSummon, input.playerId, state.activePlayerId)
      : effect.activationEligibility.type === "condition_response"
      ? conditionResponseMonsterEffectEligible(context.cardsById, state, input.playerId, effect, source) &&
        canRedirectTarget(context, state, input.playerId, source, effect)
      : effect.activationEligibility.type === "damage_timing"
        ? sourceZone === effect.activationLocation &&
          (sourceZone !== "monster_zone" || "position" in source && source.position !== "face_down_defense") &&
          damageTimingQuickEligible(context, state, input.playerId, source, zoneIndex, effect.activationEligibility.condition)
        : "activationTiming" in effect && sourceZone === effect.activationLocation &&
        (effect.activationTiming.turn === "either" || (effect.activationTiming.turn === "self") === (state.activePlayerId === input.playerId)) &&
        effect.activationTiming.phases.some((phase) => phase === state.phase);
    if ("activationTiming" in effect) {
      const threshold = effect.activationEligibility.summonedMonsterCountThisTurn;
      if (threshold) {
        const summoner = threshold.relativePlayer === "self" ? input.playerId : getOpponentPlayerId(input.playerId);
        if ((state.summonedMonsterCountsThisTurn?.[summoner] ?? 0) < threshold.minimum)
          throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Too few monsters summoned this turn");
      }
      if (effect.activationEligibility.requiresNegatedMonster && !hasNegatedFieldMonster(context, state))
        throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A monster with negated effects is required");
      const member = effect.activationAndResolutionCondition;
      if (member && !hasDifferentNameMember(context, player, definition.id, member.fieldId))
        throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A face-up member with a different name is required");
      const condition = effect.activationTiming.battlingMonster;
      if (condition) {
        const timing = state.battleContinuation?.timing;
        const pair = freezeCurrentDamageCombatants(state);
        const own = pair && ownCombatant(pair, input.playerId);
        const definition = own && context.cardsById.get(own.card.definitionId);
        if ((timing !== "start" && timing !== "before_calculation") || !own || own.position === "face_down_defense" ||
            definition?.cardType !== "monster" || condition.attribute &&
            !currentMonsterAttributes(context, state, input.playerId, own.card, definition).includes(condition.attribute) ||
            condition.cardFieldId && !definition.cardFields?.includes(condition.cardFieldId))
          throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching battle participant before calculation");
        if (pair?.target.type !== "monster" && effect.resolution.some(segment => segment.actions.some(action =>
            action.actionType === "modify_monster_stat" && statAmount(action)?.type === "battle_opponent_atk")))
          throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "No opposing battle monster");
      }
      if (sourceZone === "monster_zone" && "position" in source && source.position === "face_down_defense")
        throw new GameRuleError("FACE_DOWN_MONSTER_EFFECT_FORBIDDEN", "A field Quick Effect requires a face-up source");
      if (effect.oncePerChain && state.chainLifecycle?.status === "chain_building" &&
          state.chainLifecycle.chains.some(({ continuation: c }) => c.effectType === "monster" &&
            c.effectId === effect.effectId && isSameCardObject(c.sourceCard, source)))
        throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "This effect was already activated in this Chain");
      if (eligible && effect.afterResolution && !getSynchroSolutions(context, { ...state,
          immediateSynchro: { playerId: input.playerId, source: cardObjectIdOf(source) } }).length)
        throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "No Synchro Summon includes this source");
    }
    if (!eligible) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Quick effect cannot be activated from this location or phase");
    }
  } else if (isPhaseTriggerMonsterEffect(effect)) {
    if (sourceZone !== effect.activationLocation ||
        !phaseTriggerActivationEligible(context, state, input.playerId, source, effect, definition.id)) {
      throw new GameRuleError(
        "ACTION_NOT_ALLOWED_IN_PHASE",
        "Phase trigger requires its controller's matching ordinary open phase",
      );
    }
  } else {
    const eligibility = state.triggerTiming?.candidates.find((candidate) =>
      candidate.controllerId === input.playerId && candidate.sourceCard.instanceId === source.instanceId &&
      candidate.sourceCard.zoneVersion === source.zoneVersion && candidate.effectId === effect.effectId &&
      candidate.acquiredDefinitionId === input.acquiredDefinitionId
    );
    const sourcePositionValid = sourceZone !== "monster_zone" ||
      ("position" in source && source.position !== "face_down_defense");
    if (!monsterEffectAllowsActivationLocation(effect, sourceZone) || !sourcePositionValid ||
        state.triggerTiming?.currentPlayerId !== input.playerId || eligibility === undefined) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Trigger effect requires a current SEGOC eligibility");
    }
    if (state.triggerTiming.pendingTriggerSelection !== eligibility.eligibilityId) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Trigger effect must match the selected eligibility");
    }
    if (!optionalTriggerChainLimitAvailable(context, state, input.playerId, effect)) {
      throw new GameRuleError(
        "ACTION_NOT_ALLOWED_IN_PHASE",
        "This player already activated an optional hand self-Summon trigger in the current Chain",
      );
    }
    if (!monsterTriggerIsActionable(context, state, eligibility)) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Trigger effect requires a current SEGOC eligibility");
    }
  }
  if (effect.resolution.some(segment => segment.actions.some(action => action.actionType === "grant_attacking_atk")) &&
      (!("position" in source) || source.position !== "attack"))
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Source must be in attack position");
  const positionFailure = massPositionFailure(context, state, input.playerId, effect);
  if (positionFailure) throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", positionFailure);
  if (!selfPositionActivationRequirementsAreMet(state, effect, source))
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Source cannot change to defense position");
  if (!monsterDrawActivationRequirementsAreMet(state, effect, input.playerId))
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Declared draws exceed the available cards");
  if (effect.activationType === "ignition" && hasOnlyZeroLifePointActions(context, state, input.playerId, effect, source)) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "No positive LP amount");
  }
  assertEffectTurnUsageAvailable(state, source, definition, effect, input.playerId);
  if (effect.cost.some((action) => action.actionType === "reveal" && action.card.type === "effect_source")) {
    assertRevealSourceInHand(state, input.playerId, source);
  }
  assertLifePointCosts(player.lifePoints, effect.cost);
  return { player, source, sourceZone, definition, effect, zoneIndex };
}

function effectMonsterDefinition(
  context: RuleContext,
  definitionId: number,
): MonsterCardDefinition {
  const definition = context.cardsById.get(definitionId);
  if (definition === undefined) throw new GameRuleError("UNKNOWN_CARD_DEFINITION", `Unknown card definition: ${definitionId}`);
  if (definition.cardType !== "monster" || !definition.monsterTraits.includes("effect")) {
    throw new GameRuleError("MONSTER_HAS_NO_EFFECTS", `Card is not an effect monster: ${definitionId}`);
  }
  return definition;
}

function damageTimingQuickEligible(context: RuleContext, state: PlayingGameState,
  playerId: 0 | 1, source: CardInstance, zoneIndex: number,
  condition: Extract<ActivatedMonsterEffect, { activationEligibility: { type: "damage_timing" } }>["activationEligibility"]["condition"]): boolean {
  const damage = state.battleContinuation;
  const pair = freezeCurrentDamageCombatants(state);
  if (!damage || !pair ||
      damage.calculation.status !== (damage.timing === "after_calculation" ? "calculated" : "not_calculated") ||
      state.pendingEffectResolution !== undefined ||
      state.chainLifecycle?.status !== "chain_building" && state.quickTiming === undefined && state.triggerTiming?.layer !== "hidden_optional") return false;
  if (condition !== "opponent_attacking") {
    const own = ownCombatant(pair, playerId);
    const definition = own && context.cardsById.get(own.card.definitionId);
    return pair.target.type === "monster" && own?.position !== "face_down_defense" && definition?.cardType === "monster" &&
      (!condition.cardFieldId || !!definition.cardFields?.includes(condition.cardFieldId));
  }
  return damage.playerId !== playerId && getSpecialSummonEligibility(context, state, playerId,
    { card: source, playerId, zone: "graveyard", zoneIndex }, "special_summon").allowed;
}
