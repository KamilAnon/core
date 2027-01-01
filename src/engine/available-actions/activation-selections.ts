import { counterDistributions } from "../effects/counter-distribution.js";
import { paymentTargetContext } from "../effects/deck-cost-targets.js";
import { GameRuleError } from "../errors.js";
import { materialRequirementsMet } from "../rules/material-activation.js";
import { applyEffectCosts } from "../effects/apply-effect-costs.js";
import { spellTrapTargetGroups, targetSelections, meetsTargetGroup, preCostTargetRequirementsAreMet } from "../effects/target.js";
import type { SpellEffect } from "../../domain/card.js";
import type { CardInstance } from "../../domain/state.js";
import { materialPaymentOptions } from "../card-movement.js";
import { hasEquippedTributeCost } from "../../domain/card.js";
import type { CardObjectId } from "../../domain/card-object.js";
import { equippedTributeCandidate, monsterTributeCostCandidates } from "../effects/monster-tribute-cost.js";
import type { CostEffectAction } from "../../domain/input.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type PlayerId, type PlayingGameState } from "../../domain/state.js";
import { type ActivatedEffectDefinition, paidTargetCount, selectableEffectCosts } from "../effects/activation-preparation.js";
import { fieldReturnCandidates } from "../effects/field-return-cost.js";
import { graveyardBanishCandidates } from "../effects/graveyard-banish-cost.js";
import { deckCostCandidates } from "../effects/deck-payment.js";
import { opponentEffectMonsters, sendCostCandidates } from "../effects/spell-trap-send-to-grave-cost.js";
import { handCostCandidates, handRevealCandidates } from "../effects/hand-cost.js";
import type { RuleContext } from "../rules/context.js";
import { cartesianProduct, chooseCountRangeCombinations } from "./combinations.js";

export function effectCostSelectionOptions(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  effect: ActivatedEffectDefinition,
  source?: CardObjectId,
): readonly (readonly CostEffectAction[])[] {
  if (hasEquippedTributeCost(effect) && (!source || !equippedTributeCandidate(context, state, playerId, source))) return [];
  const selectable = selectableEffectCosts(effect);
  if (selectable.length === 0) return [[]];
  if (!source && selectable.some(cost => "card" in cost && cost.card.type === "xyz_material_selection" && cost.card.host)) return [];
  function paymentOptions(count: number | "up_to_opponent_effect_monsters" | { equalToTargetID: number }, candidates: readonly string[]) {
    if (typeof count === "number") return chooseCountRangeCombinations(candidates, count, count);
    if (count === "up_to_opponent_effect_monsters")
      return chooseCountRangeCombinations(candidates, 1, opponentEffectMonsters(context, state, playerId).length);
    const target = effect.activation.find(a => a.selection.target.targetID === count.equalToTargetID)?.selection.target;
    if (!target) return [];
    let { minimum, maximum } = target.count;
    // A hand discard alone cannot add opposing field cards. Avoid generating
    // impossible subsets of a large hand, then check actual legality after payment.
    if (effect.cost.length === 1 && target.filter.anyOf.every(branch => branch.allOf.some(c =>
      c.type === "location" && !c.negated && c.relativePlayer === "opponent" &&
      (c.zone === "monster_zone" || c.zone === "spell_trap_zone" || c.zone === "field_zone")))) {
      const opponent = state.players[getOpponentPlayerId(playerId)];
      const field = [...monsterSlots(opponent), ...opponent.spellTrapZone, opponent.fieldZone];
      maximum = Math.min(maximum, field.filter(Boolean).length);
    }
    return chooseCountRangeCombinations(candidates, minimum, maximum);
  }
  const options = selectable.map((cost) => cost.actionType === "remove_counter"
    ? counterDistributions(state.players, playerId, cost)
    : paymentOptions(cost.card.count, cost.actionType === "tribute"
      ? monsterTributeCostCandidates(context, state, playerId, cost.card, source).map(card => card.instanceId)
      : cost.actionType === "return_to_owner_hand"
      ? fieldReturnCandidates(context, state, playerId, cost.card).map(({ card }) => card.instanceId)
      : cost.card.type === "deck_selection"
      ? deckCostCandidates(context, state, playerId, cost.card).map(({ card }) => card.instanceId)
      : cost.card.type === "graveyard_selection"
      ? graveyardBanishCandidates(context, state, playerId, cost.card, source).map(({ card }) => card.instanceId)
      : cost.card.type === "xyz_material_selection"
      ? materialPaymentOptions(state.players, playerId, cost.card.host ? source : undefined).map(m => m.card.instanceId)
      : cost.actionType === "reveal"
      ? handRevealCandidates(context, state, playerId, cost.card, source).map(({ card }) => card.instanceId)
      : cost.card.type === "hand_selection"
      ? handCostCandidates(context, state, playerId, cost.card, source).map(({ card }) => card.instanceId)
      : sendCostCandidates(context, state, playerId, cost.card, source).map(({ card }) => card.instanceId))
      .map((cardInstanceIds): CostEffectAction => ({ type: cost.actionType, costID: cost.card.costID, cardInstanceIds })));
  // A card moved by one payment is no longer available to later costs.
  return options.reduce<readonly (readonly CostEffectAction[])[]>((partial, payments) =>
    partial.flatMap(chosen => {
      const used = new Set(chosen.flatMap(payment => payment.type === "remove_counter" || payment.type === "reveal" ? [] : payment.cardInstanceIds));
      return payments.filter(payment => !payment.cardInstanceIds.some(id => used.has(id)))
        .map(payment => [...chosen, payment]);
    }), [[]]);
}

// Choose cost locations on the original board, then targets on the paid board.
function* paidTargetOptions(
  context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  effect: Pick<SpellEffect, "cost" | "activation" | "resolution">, source: CardInstance,
  inputType: "activate_spell" | "activate_trap" | "activate_spell_effect" | "activate_trap_effect",
  declarationAttacker?: CardObjectId,
) {
  if ((inputType === "activate_spell_effect" || inputType === "activate_trap_effect") &&
      !preCostTargetRequirementsAreMet(context, state, playerId, effect, source)) return;
  const targeting = paymentTargetContext(context, state, playerId, source.instanceId, effect);
  for (const cost of effectCostSelectionOptions(context, state, playerId, effect, source)) {
    let preview = state;
    if (effect.cost.length) {
      try {
        const paid = applyEffectCosts(context, state, playerId, effect, source, cost,
          { inputType, playerId, cardInstanceId: source.instanceId });
        if (inputType === "activate_spell" && paid.status === "paid" &&
            !materialRequirementsMet(targeting, paid.state, playerId, effect, source)) continue;
        preview = paid.status === "paid" ? paid.state : { ...state, players: paid.state.players };
      } catch (error) {
        if (error instanceof GameRuleError) continue;
        throw error;
      }
    }
    const groups = spellTrapTargetGroups(targeting, preview, playerId, effect, source, declarationAttacker,
      { beforeCost: state, cost });
    const bounded = groups.map(group => ({ ...group, count: paidTargetCount(effect, cost, group.procedure.selection.target) }));
    if (bounded.every(({ complete, count, candidates }) => complete &&
        count.minimum <= Math.min(count.maximum, candidates.length))) yield { cost, groups: bounded };
  }
}

export function hasSpellTrapSelection(...args: Parameters<typeof paidTargetOptions>) {
  return !paidTargetOptions(...args).next().done;
}

export function spellTrapSelections(...args: Parameters<typeof paidTargetOptions>) {
  return Array.from(paidTargetOptions(...args)).flatMap(({ cost, groups }) => {
    const options = groups.map(({ procedure: { selection }, candidates, count: { minimum, maximum } }) => {
      return chooseCountRangeCombinations(candidates, minimum, maximum)
        .filter(group => meetsTargetGroup(args[0], selection.target, group, args[2]))
        .flatMap(targetSelections);
    });
    return cartesianProduct(options).map(activation => ({ cost, activation, resolution: [] as const }));
  });
}
