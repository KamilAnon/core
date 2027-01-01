import { cardObjectIdOf } from "../domain/card-object.js";
import { deckAccess } from "../domain/deck-access.js";
import type { PlayerId, Players } from "../domain/state.js";
import type { EventCause, OperationResult } from "../domain/timeline.js";
import { cardMovedEvent, moveCardObject, type CardMovementFact } from "./card-movement.js";
import { GameRuleError } from "./errors.js";
import { createEventGroup, createOperationResult } from "./timeline.js";

export function drawCards(
  players: Players,
  playerId: PlayerId,
  count: number,
  cause: EventCause,
  movementCause: "rule" | "effect_resolution",
): OperationResult<Players> {
  return drawCardsByPlayer(players, { 0: 0, 1: 0, [playerId]: count }, cause, movementCause);
}

/** Draw in a single timing group across both players, omitting zero shares. */
export function drawCardsByPlayer(
  players: Players,
  counts: Readonly<Record<PlayerId, number>>,
  cause: EventCause,
  movementCause: "rule" | "effect_resolution",
): OperationResult<Players> {
  const participants = ([0, 1] as const).filter(id => counts[id] !== 0);
  if (!participants.length || participants.some(id => !Number.isInteger(counts[id]) || counts[id] < 0))
    throw new GameRuleError("INVALID_DRAW_COUNT", "Draw count must be a positive integer");
  const movements: CardMovementFact[] = [];
  for (const playerId of participants) {
    const count = counts[playerId];
    if (players[playerId].deck.length < count) {
      throw new GameRuleError(
        "INSUFFICIENT_CARDS_TO_DRAW",
        `Player ${playerId} cannot draw ${count} card(s) from a ${players[playerId].deck.length}-card deck`,
      );
    }
    const result = moveDrawnCards(players, playerId, count);
    players = result.value;
    movements.push(...result.movements);
  }
  const moved = createEventGroup(movements.map((movement) => cardMovedEvent({
    movement, cause, method: "move", movementCause,
  })));
  const drawn = createEventGroup(movements.map((movement) => ({
    type: "card_drawn" as const,
    cause,
    card: movement.toObject.card,
    playerId: movement.fromObject.playerId,
    deckIndex: movement.fromObject.zoneIndex,
  })));
  return createOperationResult(players, [moved, drawn], deckAccess("ordered", participants));
}

export function moveDrawnCards(players: Players, playerId: PlayerId, count: number) {
  let value = players;
  const movements: CardMovementFact[] = [];
  for (let index = 0; index < count; index += 1) {
    const topCard = value[playerId].deck[0];
    if (topCard === undefined) throw new Error("Validated draw source is missing");
    const result = moveCardObject(
      value,
      { objectId: cardObjectIdOf(topCard), playerId, zone: "deck", zoneIndex: 0 },
      { playerId, zone: "hand", zoneIndex: value[playerId].hand.length },
    );
    value = result.players;
    movements.push(result.movement);
  }
  return { value, movements };
}
