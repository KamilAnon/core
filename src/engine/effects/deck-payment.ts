import type { CostAction } from "../../domain/card.js";
import { instantiateCardFilter } from "../../domain/card-filter.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { CostEffectAction } from "../../domain/input.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { filterCards } from "../card-filter.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { shuffleDeck } from "../deck-shuffle.js";
import { GameRuleError } from "../errors.js";
import type { RuleContext } from "../rules/context.js";
import { hasContinuousInfluence } from "../rules/continuous-influence.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

type Selection = Extract<CostAction, { card: { type: "deck_selection" } }>["card"];

export function redirectsDeckSend(context: Pick<RuleContext, "cardsById">, state: PlayingGameState) {
  return ([0, 1] as const).some(id => hasContinuousInfluence(context, state, id,
    op => op.type === "banish_instead_of_deck_to_grave"));
}

export function deckCostCandidates(context: RuleContext, state: PlayingGameState, playerId: PlayerId, cost: Selection) {
  if (redirectsDeckSend(context, state)) return [];
  return filterCards(context, state, instantiateCardFilter(cost.filter, playerId))
    .filter(c => c.playerId === playerId && c.zone === "deck");
}

export function payDeckSelection(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  cost: Selection, input: CostEffectAction | undefined, cause: EventCause) {
  const selected = input?.type === "send_to_grave" && input.costID === cost.costID && input.cardInstanceIds.length === 1 &&
    deckCostCandidates(context, state, playerId, cost).find(c => c.card.instanceId === input.cardInstanceIds[0]);
  if (!selected) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected one eligible card in your deck");
  const { card, zoneIndex } = selected;
  const { players, movement } = moveCardObject(state.players,
    { objectId: cardObjectIdOf(card), playerId, zone: "deck", zoneIndex },
    { playerId: card.ownerId, zone: "graveyard", zoneIndex: state.players[card.ownerId].graveyard.length });
  const event = cardMovedEvent({ movement, cause, method: "move", movementCause: "effect_cost" });
  const shuffle = shuffleDeck({ ...state, players }, playerId, cause);
  return createOperationResult(shuffle.value, [createEventGroup([event]), ...shuffle.eventGroups]);
}
