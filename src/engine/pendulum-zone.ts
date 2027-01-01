import type { SpellTrapZone } from "../domain/state.js";
import type { PendingEffectResolution } from "../domain/pending-effect.js";
import type { CardDefinition, SpellEffect } from "../domain/card.js";

export function isPendulumSlot(index: number) {
  return index === 0 || index === 4;
}

export function emptyPendulumSlots(zone: SpellTrapZone) {
  return zone.flatMap((card, index) => isPendulumSlot(index) && card === null ? [index] : []);
}

export function isPendulumMonster(card: CardDefinition | undefined) {
  return card?.cardType === "monster" && card.monsterTraits.includes("pendulum");
}

export function currentPendulumScale(
  zone: SpellTrapZone, index: number, cardsById?: ReadonlyMap<CardDefinition["id"], CardDefinition>,
) {
  const card = zone[index];
  if (!card?.pendulumZone || card.presentation !== "face_up") return undefined;
  const definition = cardsById?.get(card.definitionId);
  const monster = definition?.cardType === "monster" ? definition : undefined;
  if (card.pendulumZone === "pending") return monster?.pendulumScale;
  if (card.pendulumScaleOverride !== undefined) return card.pendulumScaleOverride;

  const effect = monster?.continuousPendulumScale;
  if (effect) {
    const other = zone[index === 0 ? 4 : 0];
    const fields = other?.pendulumZone && other.presentation === "face_up"
      ? cardsById?.get(other.definitionId)?.cardFields : undefined;
    if (!effect.unlessOtherHasAnyField.some(field => fields?.includes(field))) return effect.scale;
  }
  return monster?.pendulumScale;
}

export const pendulumActivationEffect: SpellEffect = { cost: [], activation: [], resolution: [] };

export function pendulumEffectById(card: CardDefinition | undefined, effectId: number | undefined) {
  return card?.cardType === "monster" ? card.pendulumEffects?.find(e => e.effectId === effectId) : undefined;
}

export function isPendulumActivation(card: CardDefinition | undefined, pending: PendingEffectResolution) {
  return pending.effectType === "spell" && pending.completionStrategy === "preserve_pendulum_spell" &&
    (pending.activationKind === "card_activation" ? pending.effectId === undefined : !!pendulumEffectById(card, pending.effectId)) &&
    pending.sourceZone === "spell_trap_zone" && isPendulumSlot(pending.sourceZoneIndex) && isPendulumMonster(card);
}
