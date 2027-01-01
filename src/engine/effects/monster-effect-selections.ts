import { fieldTributeCandidates } from "./field-tribute.js";
import type { TriggerEligibility } from "../../domain/trigger.js";
import { materialRequirementsMet } from "../rules/material-activation.js";
import { canApplySummonGrant } from "../rules/additional-summon.js";
import { discardedSource } from "./discarded-source.js";
import { getPlayerActionPermission } from "../player-influences.js";
import { specialSummonsProhibited } from "../rules/continuous-influence.js";
import { paidTargetCount } from "./activation-preparation.js";
import { substitutionOptions } from "./counter-substitution.js";
import { paymentTargetContext } from "./deck-cost-targets.js";
import { lacksCounterRequirements } from "./counter-requirements.js";
import { matchingDestructionRequirementsAreMet } from "./matching-destruction-eligibility.js";
import { GameRuleError } from "../errors.js";
import { massPositionFailure } from "./mass-position-eligibility.js";
import { chooseCountRangeCombinations, cartesianProduct } from "../available-actions/combinations.js";
import { isSameCardObject } from "../../domain/card-object.js";
import { liveStatDropShortfall, hasActionStats } from "../../domain/monster-stat.js";
import { mainMonsterSlotCount, emptyMainMonsterIndices, locateMonsterObject, monsterSlots } from "../../domain/monster-zones.js";
import { applyEffectCosts } from "./apply-effect-costs.js";
import { selfPositionActivationRequirementsAreMet } from "./set-battle-position.js";
import { summonPositions, getSpecialSummonEligibility, isMandatorySourceRevival } from "./special-summon.js";
import { effectCostSelectionOptions } from "../available-actions/activation-selections.js";
import { matchingReturnCandidates } from "./return-to-owner.js";
import { previewSourceReturn } from "./source-return-planning.js";
import { isActivatedMonsterEffect, resolutionActionsOf, type MonsterCardEffect } from "../../domain/card.js";
import type { EffectSelection, MonsterEffectActivationSelection } from "../../domain/input.js";
import { getOpponentPlayerId, type CardInstance, type PlayerId, type PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { allowedByPresence } from "./presence.js";
import { confirmsHand, canSelectCards, distinctSelectionNames } from "./card-selection.js";
import { compatibleCardSelectionCandidates } from "./linked-card-selection.js";
import { getTargetCandidates, targetSelections, meetsTargetGroup, monsterTargetProcedures, preCostTargetRequirementsAreMet, type TargetPayment } from "./target.js";
import { declaredMillRequirementsAreMet, monsterDrawActivationRequirementsAreMet } from "./draw-requirements.js";

/** Check activation eligibility without committing resolution choices. */
export function enumerateMonsterEffectSelections(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  effect: MonsterCardEffect,
  effectSource?: CardInstance,
  activationPreview?: TargetPayment,
  trigger?: TriggerEligibility,
): readonly EffectSelection[] {
  if (!isActivatedMonsterEffect(effect)) return [];
  const mandatoryTrigger = effect.activationType === "trigger" && !effect.optional;
  const mandatoryEvent = mandatoryTrigger && "triggerCondition" in effect;
  // A mandatory trigger's explicit deck minimum is an entry condition.
  // Draw and target checks still see the paid state.
  const millState = mandatoryEvent && activationPreview ? activationPreview.beforeCost : state;
  if (!declaredMillRequirementsAreMet(millState, effect, playerId) ||
      !monsterDrawActivationRequirementsAreMet(state, effect, playerId, trigger?.synchroNonTunerCount) ||
      massPositionFailure(context, state, playerId, effect) ||
      !selfPositionActivationRequirementsAreMet(state, effect, effectSource)) return [];
  const actions = resolutionActionsOf(effect);
  const releaseSlots = new Map<string, Set<PlayerId>>();
  if (!mandatoryEvent) for (const action of actions) {
    if (action.actionType !== "send_to_grave" || action.source.type !== "all_face_up_monsters" || action.requires) continue;
    const releases = fieldTributeCandidates(context, state);
    if (!releases.length) return [];
    const opening = new Set(releases.filter(r => r.zoneIndex < mainMonsterSlotCount(state.players[r.playerId]))
      .map(r => r.playerId));
    if (action.resultID) releaseSlots.set(action.resultID, opening);
    // A main zone can open during this resolution. A summon prohibition still applies at activation.
    const summon = action.resultID && actions.find(a => a.actionType === "special_summon" &&
      a.source.type === "effect_source" && a.requires?.resultID === action.resultID);
    if (effectSource && summon && summon.actionType === "special_summon") {
      const player = state.players[playerId];
      const index = player.hand.findIndex(c => isSameCardObject(c, effectSource));
      if (index < 0) continue;
      const check = getSpecialSummonEligibility(context, state, playerId,
        { card: effectSource, playerId, zone: "hand", zoneIndex: index }, summon.summonMethod ?? "special_summon",
        { ...summon, effectSourceId: effectSource.definitionId });
      if (!check.allowed && (check.reason !== "no_available_zone" || !opening.has(playerId))) return [];
    }
  }
  // A cost cannot lift a prohibition in order to activate a summon-only effect.
  const summonOnly = actions.some(a => a.actionType !== "selection") && actions.every(a =>
    a.actionType === "selection" || a.actionType === "special_summon" ||
    a.actionType === "summon_token" || a.actionType === "summon_token_pair");
  if (!mandatoryTrigger && summonOnly && specialSummonsProhibited(context, activationPreview?.beforeCost ?? state)) return [];
  for (const action of actions) {
    if (action.actionType === "apply_player_influence" && !mandatoryTrigger && !action.requires &&
        !canApplySummonGrant(state, playerId, action)) return [];
    if (action.actionType !== "modify_monster_stat" || action.source.type !== "effect_source") continue;
    const host = effectSource && locateMonsterObject(state.players, effectSource);
    if (!host || host.monster.position === "face_down_defense" ||
        !hasActionStats(context.cardsById.get(host.monster.definitionId), action) ||
        liveStatDropShortfall(context.cardsById, state.players, host.monster, action, "activation",
          state.battleContinuation)) return [];
  }
  const options = monsterTargetProcedures(context, state, playerId, effect, effectSource).map(({ selection }) => {
    if (selection.target.sameLevelAsHandCostID !== undefined && !activationPreview) return [];
    let candidates = getTargetCandidates(context, state, playerId, selection, effectSource, effect, state.attackContext?.attacker,
      "after_cost", activationPreview);
    if ("triggerCondition" in effect && effect.triggerCondition.type === "own_non_effect_monster_destroyed" &&
        effect.triggerCondition.targetID === selection.target.targetID)
      candidates = candidates.filter(({ card }) => trigger?.destroyedMonsters?.some(object => isSameCardObject(object, card)));
    const { minimum, maximum } = paidTargetCount(effect, activationPreview?.cost ?? [], selection.target);
    const basis = selection.target.limitBy === "fusion_hand_material_count"
      ? trigger?.fusionHandMaterialCount : trigger?.synchroNonTunerCount;
    const limit = selection.target.limitBy ? Math.min(maximum, basis ?? 0) : maximum;
    return chooseCountRangeCombinations(candidates, minimum, limit)
      .filter(group => meetsTargetGroup(context, selection.target, group, playerId))
      .flatMap(targetSelections);
  });
  const activations = cartesianProduct(options);
  if (!activations.length) return [];

  // Only the internal choice preview needs zone/position combinations. Player
  // activation always binds targets alone, regardless of pending decisions.
  let previews: readonly EffectSelection["resolution"][] = [[]];
  for (const action of actions) {
    if (action.actionType === "summon_token_pair" || action.actionType === "summon_token") {
      if (!mandatoryEvent && !getPlayerActionPermission(state, {
        performingPlayerId: playerId, actionType: "special_summon", fromZone: "token",
      }).allowed) return [];
      const token = context.cardsById.get(action.definitionId);
      const recipient = action.actionType === "summon_token" && action.relativePlayer === "opponent"
        ? getOpponentPlayerId(playerId) : playerId;
      const opening = action.actionType === "summon_token" && action.atkAndDef.type === "tribute_result" &&
        releaseSlots.get(action.atkAndDef.resultID)?.has(recipient);
      if (token?.cardType !== "monster" || !token.token ||
          !mandatoryEvent && !opening && emptyMainMonsterIndices(state.players[recipient]).length <
            (action.actionType === "summon_token" ? 1 : 2)) return [];
    }
    if (!mandatoryEvent && action.actionType === "return_to_owner_hand" && action.source.type === "matching" &&
        !action.requires && !matchingReturnCandidates(context, state, playerId, action.source.filter, effectSource).length) return [];
    // A fixed mill gates success, but offers no choice to skip the revival.
    // Only check the player's prohibition here. Other obstacles can change during resolution.
    if (effect.activationType === "ignition" && "activationLocation" in effect && effect.activationLocation === "graveyard" &&
        action.actionType === "special_summon" && action.source.type === "effect_source" &&
        action.requires?.type === "action_succeeded") {
      const { resultID } = action.requires;
      const requiredMill = actions.some(a => a.actionType === "send_to_grave" && a.resultID === resultID &&
        !a.requires && a.source.type === "deck_top" && a.source.player?.type !== "player_selection");
      if (requiredMill && !getPlayerActionPermission(state, {
        performingPlayerId: playerId, actionType: "special_summon", fromZone: "graveyard",
      }).allowed) return [];
    }
    if (action.actionType === "special_summon" && action.source.type === "effect_source" &&
        !isMandatorySourceRevival(effect) && !action.requires) {
      if (!effectSource) return [];
      const conditions = { ...action, effectSourceId: effectSource.definitionId };
      const player = state.players[playerId];
      const equipped = player.spellTrapZone.findIndex(c => c && isSameCardObject(c, effectSource));
      if (equipped >= 0) {
        if (!getSpecialSummonEligibility(context, state, playerId,
          { card: effectSource, playerId, zone: "spell_trap_zone", zoneIndex: equipped },
          action.summonMethod ?? "special_summon", conditions).allowed) return [];
        continue;
      }
      const banished = player.banishedCards.findIndex(c => c.presentation === "face_up" && isSameCardObject(c.card, effectSource));
      if (banished >= 0) {
        const eligibility = getSpecialSummonEligibility(context, state, playerId,
          { card: effectSource, playerId, zone: "banished", zoneIndex: banished, banishedPresentation: "face_up" },
          action.summonMethod ?? "special_summon", conditions);
        // A full field need not suppress a mandatory phase trigger. Missing revival provenance does.
        if (!eligibility.allowed && (eligibility.reason === "revival_not_allowed" ||
            !mandatoryTrigger || !("phaseCondition" in effect))) return [];
        continue;
      }
      const zone = player.hand.some(card => isSameCardObject(card, effectSource)) ? "hand" : "graveyard";
      const zoneIndex = player[zone].findIndex(card => isSameCardObject(card, effectSource));
      if (zoneIndex < 0 || !getSpecialSummonEligibility(context, state, playerId,
        { card: effectSource, playerId, zone, zoneIndex },
        action.summonMethod ?? "special_summon", conditions).allowed) return [];
    }
    if (mandatoryTrigger || action.actionType !== "selection" || action.selection.type !== "choose_cards" ||
        action.selection.optional || typeof action.selection.resolutionShortfall === "object" ||
        action.selection.numericBound || confirmsHand(action.selection) ||
        action.selection.candidateWindow?.type === "deck_top") continue;
    const selection = action.selection;
    const dependency = action.requires;
    let current = state;
    if (dependency) {
      const producer = actions.find(a => "resultID" in a && a.resultID === dependency.resultID);
      if (producer?.actionType === "return_to_owner_hand" && producer.source.type === "effect_source") {
        const zoneIndex = monsterSlots(state.players[playerId]).findIndex(c => c && effectSource && isSameCardObject(c, effectSource));
        const projected = previewSourceReturn(context, state, !effectSource || zoneIndex < 0 ? undefined :
          { card: effectSource, playerId, zone: "monster_zone", zoneIndex }, producer.sourceRequirement);
        if (!projected) return [];
        if (projected === "banished") continue; // No choice depends on a successful return here.
        current = projected;
      } else if ((producer?.actionType !== "special_summon" && producer?.actionType !== "return_to_owner_deck") ||
          producer.source.type !== "effect_source" ||
          producer.requires || selection.exclude?.type !== "effect_source") {
        // An independent non-source candidate must already exist for a required
        // choice after self-summon or returning the source to the Deck. Other result-dependent pools are deferred.
        continue;
      }
    }
    let candidates = compatibleCardSelectionCandidates(context, current, playerId, effect, selection,
      effectSource === undefined ? undefined : { card: effectSource });
    if (actions.some(a => a.actionType === "special_summon" && a.simultaneousFromDeck &&
        a.source.type === "selection" && a.source.selectionID === selection.selectionID)) {
      candidates = allowedByPresence(context, activationPreview?.beforeCost ?? state, playerId, candidates);
      if (selection.distinctNames && distinctSelectionNames(context, candidates) < selection.count) return [];
    }
    if (!canSelectCards(context, selection, candidates)) return [];
    if (activationPreview) continue;
    for (const summon of actions) {
      if (summon.actionType !== "special_summon" || summon.source.type !== "selection" ||
          summon.source.selectionID !== selection.selectionID) continue;
      const choices = candidates.flatMap(candidate => {
        const eligibility = getSpecialSummonEligibility(context, current, playerId, candidate,
          summon.summonMethod ?? "special_summon", { ...summon, effectSourceId: effectSource?.definitionId });
        if (!eligibility.allowed) return [];
        const positions = summonPositions(context, candidate, summon.steps[1].options);
        return eligibility.zoneIndices.flatMap(zoneIndex => positions.map(position => [
          { type: "choose_cards" as const, selectionID: selection.selectionID, cardInstanceIds: [candidate.card.instanceId] },
          { type: "choose_zone" as const, zone: "monster_zone" as const, zoneIndex },
          { type: "choose_position" as const, position },
        ]));
      });
      previews = previews.flatMap(prefix => choices.map(choice => [...prefix, ...choice]));
    }
  }
  return activations.flatMap(activation => previews.map(resolution => ({ cost: [], activation, resolution })));
}

export function enumerateMonsterEffectActivationSelections(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  effect: MonsterCardEffect,
  effectSource?: CardInstance,
  trigger = state.triggerTiming?.candidates.find(c => c.eligibilityId === state.triggerTiming?.pendingTriggerSelection),
): readonly MonsterEffectActivationSelection[] {
  const seen = new Set<string>();
  if (!isActivatedMonsterEffect(effect)) return [];
  if (!("triggerCondition" in effect && !effect.optional) &&
      (lacksCounterRequirements(context, state, playerId, effect, effectSource) || !matchingDestructionRequirementsAreMet(context, state, effect, playerId))) return [];
  if (!preCostTargetRequirementsAreMet(context, state, playerId, effect, effectSource)) return [];
  // Selectable costs only consume resources from the initial pools. Replay each
  // proposal in declaration order, including automatic payments and cleanup.
  const ordinary = effectCostSelectionOptions(context, state, playerId, effect, effectSource);
  const alternatives = effectSource ? effect.cost.flatMap((action, index) => {
    return substitutionOptions(context, state, playerId, effectSource, action, index)
      .flatMap(payment => ordinary.map(cost => [payment, ...cost]));
  }) : [];
  return [...ordinary, ...alternatives].flatMap(cost => {
    let preview = state;
    let paidSource = effectSource;
    if (effect.cost.length > 0) {
      if (!effectSource) return [];
      try {
        const paid = applyEffectCosts(context, state, playerId, effect, effectSource, cost, {
          inputType: "activate_monster_effect", playerId, cardInstanceId: effectSource.instanceId, effectId: effect.effectId,
        });
        paidSource = discardedSource(effect, effectSource, paid.eventGroups)?.card ?? effectSource;
        preview = paid.status === "paid" ? paid.state : { ...state, players: paid.state.players };
      } catch (error) {
        if (error instanceof GameRuleError) return [];
        throw error;
      }
    }
    const targeting = paymentTargetContext(context, state, playerId, effectSource?.instanceId, effect);
    if ((effect.activationType === "ignition" || effect.activationType === "quick") && paidSource &&
        !materialRequirementsMet(targeting, preview, playerId, effect, paidSource)) return [];
    return enumerateMonsterEffectSelections(targeting, preview, playerId, effect, paidSource, { beforeCost: state, cost }, trigger).flatMap(({ activation }) => {
      const key = JSON.stringify({ cost, activation });
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ cost, activation, resolution: [] as const }];
    });
  });
}
