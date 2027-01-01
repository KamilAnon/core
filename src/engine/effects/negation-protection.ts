import type { CardDefinition } from "../../domain/card.js";
import { isSameCardObject } from "../../domain/card-object.js";
import type { ChainReference } from "../../domain/chain.js";
import type { PendingEffectResolution } from "../../domain/pending-effect.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";

export function protectsCard(definition: CardDefinition | undefined) {
  return definition && definition.cardType !== "monster" && definition.negationProtection?.scope === "card";
}

// Whole-card wording is local to the field. An explicitly named effect
// retains its protection wherever that effect was activated.
export function protectsActivation(definition: CardDefinition | undefined, pending: PendingEffectResolution) {
  if (!definition || definition.cardType === "monster" || pending.effectType === "monster") return false;
  const protection = definition.negationProtection;
  return protection?.scope === "effects"
    ? pending.effectId !== undefined && protection.effectIds.includes(pending.effectId)
    : protectsCard(definition) && (pending.sourceZone === "spell_trap_zone" || pending.sourceZone === "field_zone");
}

export function protectsResponseTarget(context: RuleContext, state: PlayingGameState, current?: ChainReference) {
  const life = state.chainLifecycle;
  if (!current || life?.status !== "chain_resolving") return false;
  const ref = life.chains[current.chainNumber - 1]?.respondsTo;
  const target = ref && life.chains[ref.chainNumber - 1]?.continuation;
  return target && protectsActivation(context.cardsById.get(target.effectDefinitionId), target);
}

export function spellTrapTargetNegation(state: PlayingGameState, pending: PendingEffectResolution) {
  if (pending.sourceZone !== "spell_trap_zone" && pending.sourceZone !== "field_zone") return;
  for (const player of Object.values(state.players)) {
    const source = pending.sourceZone === "field_zone" ? player.fieldZone : player.spellTrapZone[pending.sourceZoneIndex];
    if (source && isSameCardObject(source, pending.sourceCard)) return source.targetNegation;
  }
}
