import type { CostAction, DiscardAction } from "../../domain/card.js";
import { instantiateCardFilter } from "../../domain/card-filter.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { CostEffectAction } from "../../domain/input.js";
import type { CardInstance, PlayingGameState, PlayerId } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { filterCards } from "../card-filter.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

type HandSend = Extract<CostAction, { actionType: "send_to_grave"; card: { type: "hand_selection" } }>["card"];
type HandBanish = Extract<CostAction, { actionType: "banish"; card: { type: "hand_selection" } }>["card"];
type HandReturn = Extract<CostAction, { actionType: "return_to_owner_deck" }>["card"];
type HandDiscard = Extract<DiscardAction["card"], { type: "hand_selection" }>;

export function handRevealCandidates(
  context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  payment: Extract<CostAction, { actionType: "reveal"; card: { type: "hand_selection" } }>["card"],
  source?: CardObjectId,
) {
  return filterCards(context, state, instantiateCardFilter(payment.filter, playerId), "hand_reveal")
    .filter(candidate => candidate.card.instanceId !== source?.instanceId);
}

export function handCostCandidates(
  context: RuleContext, state: PlayingGameState, playerId: PlayerId, costCard: HandDiscard | HandBanish | HandSend | HandReturn,
  source?: CardObjectId,
) {
  const paired = "withSource" in costCard && costCard.withSource;
  const template = "filter" in costCard ? costCard.filter : { anyOf: [{ allOf: [
    { type: "location", relativePlayer: costCard.relativePlayer, zone: "hand", negated: false },
    ...("cardType" in costCard && costCard.cardType !== "any" ? [{ type: "card_type", cardType: costCard.cardType, negated: false } as const] : []),
    ...("attribute" in costCard && costCard.attribute ? [{ type: "monster_attribute", attribute: costCard.attribute, negated: false } as const] : []),
    ...("race" in costCard && costCard.race ? [{ type: "monster_race", race: costCard.race, negated: false } as const] : []),
  ] }] } as const;
  return filterCards(context, state, instantiateCardFilter(template, playerId),
    "filter" in costCard ? "hand_discard" : undefined)
    .filter(candidate => candidate.playerId === playerId && candidate.zone === "hand" &&
      (!paired || source && candidate.card.instanceId !== source.instanceId));
}

export function payHandSendToGraveCost(
  context: RuleContext, state: PlayingGameState, playerId: PlayerId, costCard: HandSend, source: CardInstance,
  input: CostEffectAction | undefined, cause: EventCause,
) {
  if (input?.type !== "send_to_grave" || input.costID !== costCard.costID || input.cardInstanceIds.length !== 1) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Select exactly one card for the declared hand send cost");
  }
  const candidate = handCostCandidates(context, state, playerId, costCard, source)
    .find(({ card }) => card.instanceId === input.cardInstanceIds[0]);
  if (!candidate) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Selected hand card does not meet the send cost");
  let players = state.players;
  const cards = costCard.withSource ? [source, candidate.card] : [candidate.card];
  const events = cards.map(card => {
    const zoneIndex = players[playerId].hand.findIndex(current => isSameCardObject(current, card));
    if (zoneIndex < 0) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Missing hand payment object");
    const result = moveCardObject(players,
      { objectId: cardObjectIdOf(card), playerId, zone: "hand", zoneIndex },
      { playerId: card.ownerId, zone: "graveyard", zoneIndex: players[card.ownerId].graveyard.length });
    players = result.players;
    return cardMovedEvent({
      movement: result.movement, cause, method: "move", movementCause: "effect_cost", disclosure: { type: "public" },
    });
  });
  return createOperationResult({ ...state, players }, [createEventGroup(events)]);
}

export function payHandReturnToDeckCost(state: PlayingGameState, playerId: PlayerId, costCard: HandReturn,
  input: CostEffectAction | undefined, cause: EventCause) {
  if (input?.type !== "return_to_owner_deck" || input.costID !== costCard.costID || input.cardInstanceIds.length !== 1)
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Select one hand card to return to the top of your deck");
  const hand = state.players[playerId].hand;
  const zoneIndex = hand.findIndex(card => card.instanceId === input.cardInstanceIds[0]);
  const card = hand[zoneIndex];
  if (!card) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Return payment must come from your hand");
  const result = moveCardObject(state.players,
    { objectId: cardObjectIdOf(card), playerId, zone: "hand", zoneIndex },
    { playerId: card.ownerId, zone: "deck", zoneIndex: 0 }, { resetProperSummonState: true });
  return createOperationResult({ ...state, players: result.players }, [createEventGroup([cardMovedEvent({
    movement: result.movement, cause, method: "move", movementCause: "effect_cost",
    disclosure: { type: "selecting_player_only", selectingPlayerId: playerId },
  })])]);
}
