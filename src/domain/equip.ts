import { effectIdSchema } from "./effect-id.js";
import { monsterSlots } from "./monster-zones.js";
import { z } from "zod";
import { cardObjectIdOf, cardObjectIdSchema, isSameCardObject, type CardObjectId } from "./card-object.js";
import type { PendingEffectResolution } from "./pending-effect.js";
import type { GameState, PlayerId, BattlePosition, SpellTrapPresentation } from "./state.js";
import { type CardDefinition, type SpellCardDefinition, hasEquippedTributeCost, spellIndependentEffectById } from "./card.js";

type Players = Readonly<Record<PlayerId, {
  readonly spellTrapZone: readonly ((CardObjectId & { definitionId: number; presentation?: SpellTrapPresentation | undefined }) | null)[];
  readonly extraMonster?: { readonly slot: "A" | "B"; readonly monster: CardObjectId & { position: BattlePosition } } | undefined;
  readonly monsterZone: readonly ((CardObjectId & { position: BattlePosition }) | null)[];
}>>;

export const equipRelationSchema = z.strictObject({
  source: cardObjectIdSchema,
  hostEffectId: effectIdSchema.optional(),
  sourceEffectId: effectIdSchema.optional(),
  monster: cardObjectIdSchema,
}).readonly();
export type EquipRelation = z.infer<typeof equipRelationSchema>;

export function hostEquipmentLimitReached(relations: readonly EquipRelation[] | undefined, host: CardObjectId,
  effectId: number, allowMultiple?: boolean) {
  return !allowMultiple && relations?.some(r => r.hostEffectId === effectId && isSameCardObject(r.monster, host));
}

export function faceUpEquipSource(players: Players, source: CardObjectId) {
  for (const player of Object.values(players)) {
    const card = player.spellTrapZone.find(c => c && c.presentation !== "face_down" && isSameCardObject(c, source));
    if (card) return card;
  }
  return undefined;
}

export function hasFaceUpEquipMonster(players: Players, monster: CardObjectId): boolean {
  return Object.values(players).some(player => monsterSlots(player).some(c =>
    c && c.position !== "face_down_defense" && isSameCardObject(c, monster)));
}

/** Historical identity survives loss of either endpoint. */
export function frozenEquipTarget(pending: PendingEffectResolution, cardsById: ReadonlyMap<number, CardDefinition>): CardObjectId | undefined {
  if (pending.effectType !== "spell" || pending.completionStrategy !== "resolve_equip_spell") return undefined;
  const definition = cardsById.get(pending.sourceCard.definitionId);
  if (definition?.cardType !== "spell" || definition.spellType !== "equip") return undefined;
  const target = pending.targetsById.find(entry => entry.targetId === 0)?.targets[0];
  return target && cardObjectIdOf(target.card);
}

export function equippedMonster(state: Pick<GameState, "equipRelations">, source: CardObjectId): CardObjectId | undefined {
  return state.equipRelations?.find(r => isSameCardObject(r.source, source))?.monster;
}

/** Only the fixed tribute removes its own Equip as part of paying the cost. */
export function equipEffectCompletion(definition: SpellCardDefinition, zone: string, effectId: number | undefined) {
  const effect = effectId === undefined ? undefined : spellIndependentEffectById(definition, effectId);
  return zone === "graveyard" || (zone === "spell_trap_zone" && effect && hasEquippedTributeCost(effect))
    ? "none" : "preserve_equip_spell";
}
