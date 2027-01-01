import { pendulumEffectById, isPendulumActivation } from "./pendulum-zone.js";
import { isActivatedMonsterEffect, spellTrapCardActivationEffect,
  type ActivatedMonsterEffect, type CardDefinition, type SpellTrapCardActivationEffect,
  type SpellTrapIndependentEffect, type TrapIndependentEffect } from "../domain/card.js";
import { isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import type { Chain, ChainLifecycle } from "../domain/chain.js";
import type { EffectMatcher } from "../domain/effect-matcher.js";
import type { PendingSummon, PlayerId } from "../domain/state.js";
import { matchesAnyEffectMatcher, type ActivatedEffectContext } from "./effect-matcher.js";

export type ActivatedEffectMember = ActivatedMonsterEffect | SpellTrapCardActivationEffect |
  SpellTrapIndependentEffect | TrapIndependentEffect;
export type BoundActivatedEffect = ActivatedEffectContext & { readonly chain: Chain } & (
  { readonly type: "member"; readonly member: ActivatedEffectMember } |
  { readonly type: "empty_card_activation"; readonly member?: undefined }
);

/** Bind only the frozen declaration of this Link, never the source's live object. */
export function bindActivatedEffect(cardsById: ReadonlyMap<number, CardDefinition>, chain: Chain): BoundActivatedEffect {
  const pending = chain.continuation;
  const definition = cardsById.get(pending.effectDefinitionId);
  const invalid = (): never => { throw new Error("Activated effect binding invariant violated"); };
  const pendulum = isPendulumActivation(definition, pending);
  if (!definition || (!pendulum && definition.cardType !== pending.effectType)) return invalid();
  const group = pending.targetsById.length === 1 ? pending.targetsById[0] : undefined;
  const context: Omit<ActivatedEffectContext, "member"> & { readonly chain: Chain } = {
    chain, activatingPlayerId: pending.activatingPlayerId, sourceZone: pending.sourceZone,
    ...(group?.targets.length === 1 ? { singleTarget: { targetId: group.targetId, zone: group.targets[0]!.zone } } : {}),
    effectType: pending.effectType, sourceCardFields: definition.cardFields ?? [],
    ...(definition.cardType === "spell" && definition.spellType === "equip" ? { activationSubtype: "equip_spell_activation" } :
      definition.cardType === "spell" && definition.spellType === "continuous" ? { activationSubtype: "continuous_spell_activation" } :
      definition.cardType === "trap" && definition.trapType === "continuous" ? { activationSubtype: "continuous_trap_activation" } :
      definition.cardType === "trap" && definition.trapType === "counter" ? { activationSubtype: "counter_trap_activation" } : {}),
    activationKind: pending.effectType === "monster" ? "effect_activation" : pending.activationKind,
  };
  if (pendulum) {
    const member = pendulumEffectById(definition, pending.effectId);
    return member ? { ...context, type: "member", member } : { ...context, type: "empty_card_activation" };
  }
  if (definition.cardType === "monster") {
    const member = (definition.effects ?? []).find((effect) => effect.effectId === pending.effectId);
    if (member === undefined || !isActivatedMonsterEffect(member)) return invalid();
    return { ...context, type: "member", member };
  }
  if (pending.effectType === "monster") return invalid();
  if (pending.effectId === undefined) {
    const emptyAllowed = definition.cardType === "spell"
      ? definition.spellType === "continuous" || definition.spellType === "field" || definition.spellType === "equip"
      : definition.trapType === "continuous";
    if (pending.activationKind !== "card_activation" || !emptyAllowed ||
        spellTrapCardActivationEffect(definition.effects) !== undefined) return invalid();
    return { ...context, type: "empty_card_activation" };
  }
  const member = definition.effects.find((effect) => effect.effectId === pending.effectId);
  if (member === undefined || !("activationKind" in member)) return invalid();
  if (pending.activationKind === "effect_activation") {
    if (member.activationKind !== "effect_activation") return invalid();
  } else if (member.activationKind !== "card_activation" &&
      !(definition.cardType === "trap" && definition.trapType === "continuous" &&
        member.activationType === "quick" && "mayActivateWithCard" in member && member.mayActivateWithCard === true)) {
    return invalid();
  }
  return { ...context, type: "member", member };
}

export function matchesTopActivatedEffect(
  cardsById: ReadonlyMap<number, CardDefinition>, lifecycle: ChainLifecycle | undefined,
  respondingPlayerId: PlayerId, matchers: readonly EffectMatcher[], pendingSummon?: PendingSummon, responder?: CardObjectId,
  countDestruction?: (bound: BoundActivatedEffect) => number,
): boolean {
  if (lifecycle?.status !== "chain_building") return false;
  const top = lifecycle.chains.at(-1);
  if (top === undefined) return false;
  const bound = {
    ...bindActivatedEffect(cardsById, top),
    targetsResponder: !!responder && top.continuation.targetsById.some(group =>
      group.targets.some(target => isSameCardObject(target.card, responder))),
  };
  // The first Link answers the procedure. Its ordinary activation-negation actions are not selected.
  if (pendingSummon?.method === "normal" && top.chainNumber === 1 && bound.member && "summonNegation" in bound.member &&
      bound.member.summonNegation?.resolution === "negate_and_destroy") {
    return matchesAnyEffectMatcher({ ...bound, member: undefined,
      destroysFieldSummon: pendingSummon.handIndex === undefined,
    }, respondingPlayerId, matchers);
  }
  if (countDestruction && matchers.some(matcher => matcher.allOf.some(predicate =>
    predicate.type === "definite_field_destruction" && predicate.minResponderCards !== undefined))) {
    return matchesAnyEffectMatcher({ ...bound, responderDestructionCount: countDestruction(bound) },
      respondingPlayerId, matchers);
  }
  return matchesAnyEffectMatcher(bound, respondingPlayerId, matchers);
}
