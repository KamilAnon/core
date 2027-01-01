import { isReceivedDamageCondition } from "../domain/card.js";
import { sameHistoryIdentity } from "./history-binding.js";
import { isBattleEndTriggerEffect, isBattleDamageTimingEffect } from "../domain/battle-damage-trigger-contract.js";
import type { PlayingGameState } from "../domain/state.js";
import type { CardDefinition, ActivatedMonsterEffect, SpellTrapEffectMember, TrapIndependentEffect, TriggerCondition } from "../domain/card.js";

export type DamageStepActivatedEffect = ActivatedMonsterEffect |
  Exclude<SpellTrapEffectMember, { readonly effectType: "continuous" }> | TrapIndependentEffect;

export interface DamageStepEffectEligibility {
  readonly throughoutDamageStep: boolean;
  readonly startAndBeforeCalculationOnly: boolean;
}

export interface DamageStepActivationContext {
  readonly definition: CardDefinition;
  readonly activationKind: "card_activation" | "effect_activation";
}

/** Classifies one validated activated member, independently of its live activation facts. */
export function classifyDamageStepEffect(effect: DamageStepActivatedEffect, context?: DamageStepActivationContext): DamageStepEffectEligibility {
  if ("activationType" in effect && (isBattleDamageTimingEffect(effect) || isBattleEndTriggerEffect(effect) ||
      "triggerCondition" in effect && (effect.triggerCondition.type === "self_dealt_battle_damage" ||
      effect.triggerCondition.type === "self_destroyed_opponent_after_calculation") || isDamageTimingQuickEffect(effect))) return { throughoutDamageStep: false, startAndBeforeCalculationOnly: false };
  const counterCardActivation = context?.definition.cardType === "trap" && context.definition.trapType === "counter" &&
    context.activationKind === "card_activation" && "activationKind" in effect && effect.activationKind === "card_activation";
  const activationNegation = "activationEligibility" in effect &&
    effect.activationEligibility?.type === "condition_response" &&
    effect.resolution.some(segment => segment.actions.some(action => action.actionType === "negate_activation"));
  const eventTrigger = "activationType" in effect && effect.activationType === "trigger" &&
    "triggerCondition" in effect && (effect.optional === false || isReceivedDamageCondition(effect.triggerCondition) || isSelfChangeCondition(effect.triggerCondition));
  const fastMember = context?.activationKind === "card_activation"
    ? "activationKind" in effect && effect.activationKind === "card_activation" &&
      (context.definition.cardType === "trap" ||
        context.definition.cardType === "spell" && context.definition.spellType === "quick_play")
    : "activationType" in effect && effect.activationType === "quick";
  const directStatChange = fastMember &&
    effect.resolution.some(segment => segment.actions.some(action =>
      action.actionType === "modify_monster_stat" && !action.requires)) &&
    (!context || context.definition.effects?.some(member => sameHistoryIdentity(member, effect)) === true);
  return { throughoutDamageStep: counterCardActivation || activationNegation || eventTrigger,
    startAndBeforeCalculationOnly: directStatChange };
}

function isSelfChangeCondition(condition: TriggerCondition): boolean {
  if (condition.type === "any_of") return condition.conditions.every(isSelfChangeCondition);
  return condition.type === "self_moved" || condition.type === "self_drawn" ||
    condition.type === "self_added_to_hand_except_draw" ||
    condition.type === "self_flip_summoned" || condition.type === "self_normal_summoned" || condition.type === "self_special_summoned" ||
    condition.type === "self_special_summoned_from_hand" || condition.type === "self_special_summoned_from_graveyard";
}

export function statDeadlinesAllowActivation(effect: DamageStepActivatedEffect, inDamageStep: boolean, awaitingCalculation: boolean) {
  return effect.resolution.every(segment => segment.actions.every(action => {
    if (action.actionType !== "modify_monster_stat") return true;
    if (action.lifetime.type === "until_damage_step_end") return inDamageStep;
    if (action.lifetime.type === "until_calculation_end") return inDamageStep && awaitingCalculation;
    return true;
  }));
}

/** Only new activations consume this query; existing Chain resolution is unchanged. */
export function damageStepAllowsEffectActivation(
  state: Pick<PlayingGameState, "battleStep" | "battleContinuation"> & Partial<Pick<PlayingGameState, "chainLifecycle">>,
  effect: DamageStepActivatedEffect | undefined,
  context?: DamageStepActivationContext,
): boolean {
  // Selecting the comparison basis never grants a new Damage Step window.
  if (effect?.resolution.some(s => s.actions.some(a => a.actionType === "compare_original_stats")) &&
      (state.battleContinuation?.target.type !== "monster" || state.battleContinuation.calculation.status !== "not_calculated"))
    return false;
  if (effect && !statDeadlinesAllowActivation(effect, state.battleStep === "damage" && !!state.battleContinuation,
      state.battleContinuation?.calculation.status === "not_calculated")) return false;
  if (context?.activationKind === "card_activation" && context.definition.cardType === "spell" &&
      context.definition.spellType === "quick_play" &&
      context.definition.activationCondition?.type === "own_monster_destroyed_opponent_after_calculation")
    return state.battleStep === "damage" && state.battleContinuation?.timing === "after_calculation" &&
      damageTimingFirstChainAllowsActivation(state);
  if (effect && "triggerCondition" in effect && (effect.triggerCondition.type === "self_dealt_battle_damage" ||
      effect.triggerCondition.type === "self_destroyed_opponent_after_calculation"))
    return state.battleStep === "damage" && state.battleContinuation?.timing === "after_calculation" && damageTimingFirstChainAllowsActivation(state);
  if (effect !== undefined && "activationType" in effect && (isBattleEndTriggerEffect(effect) ||
      "triggerCondition" in effect && effect.triggerCondition.type === "normal_monster_destroyed_by_battle"))
    return state.battleStep === "damage" && state.battleContinuation?.timing === "end" && damageTimingFirstChainAllowsActivation(state);
  if (effect !== undefined && isDamageTimingQuickEffect(effect))
    return state.battleStep === "damage" && state.battleContinuation?.timing === effect.activationEligibility.timing &&
      damageTimingFirstChainAllowsActivation(state);
  if (effect !== undefined && "activationType" in effect && isBattleDamageTimingEffect(effect))
    return state.battleStep === "damage" && "triggerCondition" in effect &&
      (effect.triggerCondition.type === "self_battle_damage_timing" || effect.triggerCondition.type === "controller_battle_damage_timing") &&
      state.battleContinuation?.timing === effect.triggerCondition.timing && damageTimingFirstChainAllowsActivation(state);
  if (state.battleStep !== "damage") return true;
  if (effect === undefined) return false;
  if ("triggerCondition" in effect && effect.triggerCondition.type === "own_non_effect_monster_destroyed") return true;
  const eligibility = classifyDamageStepEffect(effect, context);
  return eligibility.throughoutDamageStep || eligibility.startAndBeforeCalculationOnly &&
    (state.battleContinuation?.timing === "start" || state.battleContinuation?.timing === "before_calculation");
}

export function isDamageTimingQuickEffect(effect: DamageStepActivatedEffect): effect is
  Extract<ActivatedMonsterEffect, { activationEligibility: { type: "damage_timing" } }> {
  return "activationType" in effect && effect.activationType === "quick" &&
    "activationEligibility" in effect && effect.activationEligibility?.type === "damage_timing";
}

/** A timing-limited member can start or join only the actual first sequence. */
export function damageTimingFirstChainAllowsActivation(
  state: Pick<PlayingGameState, "battleContinuation"> & Partial<Pick<PlayingGameState, "chainLifecycle">>,
): boolean {
  const damage = state.battleContinuation;
  if (damage === undefined) return false;
  const chain = state.chainLifecycle;
  if (chain !== undefined && chain.status !== "idle")
    return chain.status === "chain_building" && damage.firstTimingChain !== undefined &&
      chain.sequenceId === damage.firstTimingChain.sequenceId &&
      sameHistoryIdentity(chain.chains[0]?.activationEvent, damage.firstTimingChain.activationEvent) &&
      sameHistoryIdentity(chain.resumeState.damageResume, { declaration: damage.declaration, timing: damage.timing });
  return damage.firstOpportunity === "open" && damage.firstTimingChain === undefined;
}
