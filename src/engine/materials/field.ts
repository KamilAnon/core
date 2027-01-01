import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { extraDeckSummonIndices, monsterSlots, type MonsterField, type OpposingField } from "../../domain/monster-zones.js";
import type { CardInstance, MonsterInstance, PlayerId, PlayerState, SpecialSummonPosition } from "../../domain/state.js";

export type Field = MonsterField & Pick<PlayerState, "id" | "extraDeck">;
export type ExactSelection = { readonly target: CardObjectId; readonly materials: readonly CardObjectId[] };

export interface FieldMaterial {
  readonly id: CardObjectId;
  readonly card: MonsterInstance;
  readonly playerId: PlayerId;
  readonly zoneIndex: number;
  readonly position: SpecialSummonPosition;
  readonly level: number;
}

export interface ExtraTarget {
  readonly card: CardInstance;
  readonly playerId: PlayerId;
  readonly zone: "extra_deck";
  readonly zoneIndex: number;
  readonly extraDeckPresentation: "face_down";
}

/** Source order is significant. A repeated instance has no unambiguous source. */
export function* fieldTargets(player: Field, exact?: ExactSelection): Generator<ExtraTarget> {
  const extra = player.extraDeck ?? [];
  const ids = [...monsterSlots(player).flatMap(m => m ? [m.instanceId] : []),
    ...extra.map(entry => entry.card.instanceId)];
  if (new Set(ids).size !== ids.length) return;
  for (const [zoneIndex, { card, presentation }] of extra.entries()) {
    if (presentation !== "face_down" || card.ownerId !== player.id || exact && !isSameCardObject(exact.target, card)) continue;
    yield { card, zoneIndex, playerId: player.id, zone: "extra_deck", extraDeckPresentation: presentation };
  }
}

export function fieldLandings(player: MonsterField, opponent: OpposingField, materials: readonly FieldMaterial[]) {
  return extraDeckSummonIndices(player, opponent, "face_down", materials.map(m => m.id))
    .flatMap(zoneIndex => [{ zoneIndex, position: "attack" as const }, { zoneIndex, position: "face_up_defense" as const }]);
}
