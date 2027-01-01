import type { CardFieldId } from "../domain/card-field.js";
import type { CardZone } from "../domain/card-filter.js";
import type { ActivationAction, ResolutionSegment } from "../domain/card.js";
import type { EffectMatcher, EffectMatcherPredicate } from "../domain/effect-matcher.js";
import type { PlayerId } from "../domain/state.js";
import { resolutionMovementSources } from "./resolution-action-sources.js";

/** Frozen activation facts only; querying never reads live card locations. */
export interface ActivatedEffectContext {
  readonly activatingPlayerId: PlayerId;
  readonly sourceZone: CardZone;
  readonly sourceCardFields?: readonly CardFieldId[];
  readonly effectType: "monster" | "spell" | "trap";
  readonly activationKind: "card_activation" | "effect_activation";
  readonly activationSubtype?: "equip_spell_activation" | "continuous_spell_activation" | "continuous_trap_activation" | "counter_trap_activation";
  readonly responderDestructionCount?: number;
  readonly destroysFieldSummon?: boolean;
  readonly targetsResponder?: boolean;
  readonly singleTarget?: { readonly targetId: number; readonly zone: CardZone };
  readonly member?: {
    readonly activation: readonly ActivationAction[];
    readonly resolution: readonly ResolutionSegment[];
  } | undefined;
}

export type FrozenActivationPredicate = Extract<EffectMatcherPredicate, {
  type: "activating_player" | "activation_location" | "effect_type" | "activation_kind";
}>;
export function matchesFrozenActivationPredicate(
  context: Omit<ActivatedEffectContext, "member">, relativeToPlayerId: PlayerId, predicate: FrozenActivationPredicate,
): boolean {
  switch (predicate.type) {
    case "activating_player": return (context.activatingPlayerId === relativeToPlayerId) === (predicate.relativePlayer === "self");
    case "activation_location": return context.sourceZone === predicate.zone;
    case "effect_type": return context.effectType === predicate.effectType;
    case "activation_kind": return context.activationKind === predicate.activationKind;
  }
}

/** Each input is one possible resolution at activation, before subsequent responses.
 * A chosen activation branch supplies only its own member.
 */
export function definiteFieldDestruction(outcomes: readonly ActivatedEffectContext[]): boolean {
  return outcomes.length > 0 && outcomes.every(context => {
    if (context.destroysFieldSummon) return true;
    if (!context.member) return false;
    for (const { action, sourceZones } of resolutionMovementSources(context.member, context.sourceZone)) {
      if (action.actionType !== "destroy" || action.requires ||
          action.requiredTargetController || action.requiredTargetPosition || action.requiredTargetStat) continue;
      const source = action.source;
      if (source.type === "selection" && !context.member.resolution.some(segment =>
        segment.actions.some(step => step.actionType === "selection" && !step.requires &&
          step.selection.type === "choose_cards" && step.selection.selectionID === source.selectionID &&
          !step.selection.optional))) continue;
      const zones = source.type === "target" && context.singleTarget?.targetId === source.targetID
        ? [context.singleTarget.zone] : sourceZones;
      if (zones.length && zones.every(zone =>
        zone === "monster_zone" || zone === "spell_trap_zone" || zone === "field_zone")) return true;
    }
    return false;
  });
}

export function matchesEffectMatcher(
  context: ActivatedEffectContext, respondingPlayerId: PlayerId, matcher: EffectMatcher,
): boolean {
  return matcher.allOf.every(predicate => {
    if (predicate.type === "equip_spell_activation" || predicate.type === "continuous_spell_activation" ||
        predicate.type === "continuous_trap_activation" || predicate.type === "counter_trap_activation") {
      const isSpell = predicate.type === "equip_spell_activation" || predicate.type === "continuous_spell_activation";
      return context.activationSubtype === predicate.type && context.activationKind === "card_activation" &&
        context.effectType === (isSpell ? "spell" : "trap");
    }
    if (predicate.type === "definite_field_destruction") return predicate.minResponderCards === undefined
      ? definiteFieldDestruction([context])
      : (context.responderDestructionCount ?? 0) >= predicate.minResponderCards;
    if (predicate.type === "source_card_field") return context.sourceCardFields?.includes(predicate.fieldId) ?? false;
    if (predicate.type === "targets_responder") return context.targetsResponder === true;
    if (predicate.type === "fixed_damage_to_responder") {
      if (context.member === undefined || context.activatingPlayerId === respondingPlayerId) return false;
      return context.member.resolution.some(segment => segment.actions.some(action =>
        action.actionType === "damage" && action.targetPlayer.relativePlayer === "opponent" &&
        action.requires === undefined && typeof action.amount === "number" &&
        Number.isInteger(action.amount) && action.amount > 0));
    }
    if (predicate.type !== "resolution_action") return matchesFrozenActivationPredicate(context, respondingPlayerId, predicate);
    if (context.member === undefined) return false;
    for (const { action, sourceZones } of resolutionMovementSources(context.member, context.sourceZone)) {
      if (!predicate.actionTypes.some(type => type === action.actionType)) continue;
      if (predicate.source !== undefined) {
        if (!sourceZones.includes(predicate.source.zone)) continue;
        // A summon from the GY requires a monster there. A Trap summoning itself
        // only becomes one on the field, but still counts for unrestricted summons.
        if (predicate.source.zone === "graveyard" && action.actionType === "special_summon" &&
            "source" in action && action.source.type === "effect_source" && context.effectType !== "monster") continue;
        // A mixed return commits to one zone when targeted, before the response window.
        if (action.actionType === "return_to_owner_hand" && action.source.type === "target" &&
            sourceZones.includes("monster_zone") && sourceZones.includes("graveyard") &&
            (context.singleTarget?.targetId !== action.source.targetID || context.singleTarget.zone !== predicate.source.zone)) continue;
      }
      if (predicate.destination === undefined || (action.destination.type === "owner_deck"
          ? ["deck", "extra_deck"].includes(predicate.destination.zone)
          : action.destination.zone === predicate.destination.zone)) return true;
    }
    return false;
  });
}

export function matchesAnyEffectMatcher(
  context: ActivatedEffectContext, respondingPlayerId: PlayerId, matchers: readonly EffectMatcher[],
): boolean {
  return matchers.some((matcher) => matchesEffectMatcher(context, respondingPlayerId, matcher));
}
