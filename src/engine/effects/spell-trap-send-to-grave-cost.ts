import { retainsTrapType } from "../../domain/monster-properties.js";
import { equippedMonster } from "../../domain/equip.js";
import type { CostAction } from "../../domain/card.js";
import type { CardObjectId } from "../../domain/card-object.js";
import type { CostEffectAction } from "../../domain/input.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type CardInstance, type PlayingGameState, type PlayerId } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { graveyardDestination, routeCardsToOwnersGraveyards } from "../graveyard.js";
import { isPendulumMonster } from "../pendulum-zone.js";
import { fieldMonsterIdentity, fieldReturnToDeckProhibited } from "../rules/continuous-influence.js";
import type { RuleContext } from "../rules/context.js";
import { createOperationResult } from "../timeline.js";

type SendSelection = Extract<CostAction, { actionType: "send_to_grave"; card: {
  type: "face_up_field_selection" | "spell_trap_zone_selection" | "hand_or_field_selection" | "controlled_monster_selection"
} }>["card"];

export function opponentEffectMonsters(context: RuleContext, state: PlayingGameState, playerId: PlayerId) {
  const opponent = getOpponentPlayerId(playerId);
  return monsterSlots(state.players[opponent]).flatMap((card, zoneIndex) => {
    if (!card || card.position === "face_down_defense") return [];
    const definition = context.cardsById.get(card.definitionId);
    return definition?.cardType === "monster" && fieldMonsterIdentity(context, state, opponent, card, definition).effect
      ? [{ card, zoneIndex }] : [];
  });
}

export function sendCostCandidates(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  selection: SendSelection, source?: CardObjectId) {
  const player = state.players[playerId];
  const candidates: { card: CardInstance; zone: "hand" | "monster_zone" | "spell_trap_zone" | "field_zone"; zoneIndex: number }[] = [];
  if (selection.type === "hand_or_field_selection") {
    player.hand.forEach((card, zoneIndex) => candidates.push({ card, zone: "hand", zoneIndex }));
    if (player.fieldZone) candidates.push({ card: player.fieldZone, zone: "field_zone", zoneIndex: 0 });
  }
  const field = selection.type === "face_up_field_selection" ? selection : undefined;
  if (field && !field.monsterOnly && !field.faceUpContinuousTrapOnly && player.fieldZone?.presentation === "face_up")
    candidates.push({ card: player.fieldZone, zone: "field_zone", zoneIndex: 0 });
  if (selection.type !== "spell_trap_zone_selection") {
    monsterSlots(player).forEach((card, zoneIndex) => {
      if (field && card && (card.position === "face_down_defense" ||
          field.faceUpContinuousTrapOnly && !retainsTrapType(context.cardsById.get(card.definitionId)))) return;
      if (card && !card.token && !card.banishOnLeave) candidates.push({ card, zone: "monster_zone", zoneIndex });
    });
  }
  if (selection.type !== "controlled_monster_selection" && !field?.monsterOnly) {
    player.spellTrapZone.forEach((card, zoneIndex) => {
      if (!card || field && card.presentation !== "face_up") return;
      if (selection.type === "spell_trap_zone_selection" || selection.type === "face_up_field_selection") {
        if ("faceUpEquipOnly" in selection && selection.faceUpEquipOnly && (card.presentation === "face_down" || !equippedMonster(state, card))) return;
        if (selection.faceUpContinuousTrapOnly) {
          const definition = context.cardsById.get(card.definitionId);
          if (card.presentation !== "face_up" || definition?.cardType !== "trap" || definition.trapType !== "continuous") return;
        }
      }
      candidates.push({ card, zone: "spell_trap_zone", zoneIndex });
    });
  }
  return candidates.flatMap(({ card, zone, zoneIndex }) => {
    if ("banishOnLeave" in card && card.banishOnLeave) return [];
    if (!field && selection.type !== "spell_trap_zone_selection" && card.instanceId === source?.instanceId) return [];
    // Prohibiting returns to the Deck also prevents the face-up Extra Deck redirect.
    if (zone !== "hand" && isPendulumMonster(context.cardsById.get(card.definitionId)) &&
        !fieldReturnToDeckProhibited(context, state)) return [];
    const destination = graveyardDestination(state.players, card, zone, context);
    return destination.zone === "graveyard" ? [{ card, zone, zoneIndex }] : [];
  });
}

export function paySelectedSendCost(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  selection: SendSelection, source: CardObjectId, input: CostEffectAction | undefined, cause: EventCause) {
  if (input?.type !== "send_to_grave" || input.costID !== selection.costID || !input.cardInstanceIds.length ||
      selection.count === 1 && input.cardInstanceIds.length !== 1)
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Send-to-grave cost requires the declared selection");
  const ids = input.cardInstanceIds;
  const selected = sendCostCandidates(context, state, playerId, selection, source)
    .filter(({ card }) => ids.includes(card.instanceId));
  if (selected.length !== ids.length || selection.count !== 1 &&
      ids.length > opponentEffectMonsters(context, state, playerId).length)
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Select eligible cards within the payment limit");
  const result = routeCardsToOwnersGraveyards(state.players, selected.map(({ card, zone, zoneIndex }) => ({
    card, previousControllerId: playerId, previousZone: zone, previousZoneIndex: zoneIndex,
  })), cause, { method: "move", cause: "effect_cost" }, context);
  return createOperationResult({ ...state, players: result.value }, result.eventGroups);
}
