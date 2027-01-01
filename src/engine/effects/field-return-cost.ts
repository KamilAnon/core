import type { CostAction } from "../../domain/card.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { CostEffectAction } from "../../domain/input.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject, xyzCleanupEvents } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import { returnsToExtraDeck } from "./source-return-planning.js";

type ReturnCost = Extract<CostAction, { actionType: "return_to_owner_hand" }>;

export function fieldReturnCandidates(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, selection: ReturnCost["card"]) {
  const player = state.players[playerId];
  const candidates: { card: CardInstance; zone: "monster_zone" | "spell_trap_zone" | "field_zone"; zoneIndex: number }[] = [];
  monsterSlots(player).forEach((card, zoneIndex) => {
    if (card && (selection.type === "controlled_monster_selection" || card.position !== "face_down_defense") && !card.token && !card.banishOnLeave)
      candidates.push({ card, zone: "monster_zone", zoneIndex });
  });
  if (selection.type === "face_up_field_selection" && !selection.monsterOnly) {
    player.spellTrapZone.forEach((card, zoneIndex) => {
      if (card?.presentation === "face_up" && !card.banishOnLeave) candidates.push({ card, zone: "spell_trap_zone", zoneIndex });
    });
    if (player.fieldZone?.presentation === "face_up" && !player.fieldZone.banishOnLeave)
      candidates.push({ card: player.fieldZone, zone: "field_zone", zoneIndex: 0 });
  }
  return candidates.filter(({ card }) => !returnsToExtraDeck(context.cardsById.get(card.definitionId)));
}

export function payFieldReturnCost(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  action: ReturnCost, input: CostEffectAction | undefined, cause: EventCause) {
  if (input?.type !== "return_to_owner_hand" || input.costID !== action.card.costID || input.cardInstanceIds.length !== 1)
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Return payment requires one card");
  const selected = fieldReturnCandidates(context, state, playerId, action.card)
    .find(({ card }) => card.instanceId === input.cardInstanceIds[0]);
  if (!selected) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Select an eligible card that can return to hand");
  const { card, zone, zoneIndex } = selected;
  const { players, movement, cleanups } = moveCardObject(state.players,
    { playerId, zone, zoneIndex, objectId: cardObjectIdOf(card) },
    { playerId: card.ownerId, zone: "hand", zoneIndex: state.players[card.ownerId].hand.length });
  const event = cardMovedEvent({ movement, cause, method: "move", movementCause: "effect_cost",
    ...("position" in card && card.position === "face_down_defense" ? {} : { disclosure: { type: "public" as const } }) });
  return { ...createOperationResult({ ...state, players }, [createEventGroup([event, ...xyzCleanupEvents(cleanups)])]), returned: card };
}
