import type { RuleContext } from "../rules/context.js";
import { graveyardDestination, pendulumFieldDestination } from "../graveyard.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { CardInstance, Players } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { type CardObjectDestination, cardMovedEvent, locateCardObject, moveCardObjects, xyzCleanupEvents } from "../card-movement.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import type { EffectCardSelectionReference } from "./card-selection.js";

export interface SelectedCardsGraveResult extends OperationResult<Players> {
  readonly movedCount: number;
  readonly sentCards: readonly CardInstance[];
}

export function sendSelectedCardsToOwnerGraveyard(
  players: Players,
  selectedCards: readonly EffectCardSelectionReference[],
  cause: EventCause,
  method: "move" | "discard" | "tribute" = "move",
  redirectFrom: false | "deck" | "monster_zone" = false,
  context?: Pick<RuleContext, "cardsById">,
): SelectedCardsGraveResult {
  const ruleMove = "source" in cause && cause.source === "rule";
  const seen = new Set<string>();
  const { players: value, movements, cleanups } = moveCardObjects(players, selectedCards.flatMap(selected => {
    const source = { objectId: cardObjectIdOf(selected.card), playerId: selected.playerId,
      zone: selected.zone, zoneIndex: selected.zoneIndex };
    const located = locateCardObject(players, source);
    if (!located || seen.has(located.card.instanceId)) return [];
    seen.add(located.card.instanceId);
    const playerId = located.card.ownerId;
    const banish = located.zone === redirectFrom ||
      "banishOnLeave" in located.card && located.card.banishOnLeave;
    return [{ source, destination: (current: Players): CardObjectDestination => banish
      ? { playerId, zone: "banished", zoneIndex: current[playerId].banishedCards.length,
          presentation: "face_up", banishReason: ruleMove ? "rule" : "effect_resolution" }
      : pendulumFieldDestination(current, located.card, located.zone, context) ??
        graveyardDestination(current, located.card, located.zone, context) }];
  }));
  return {
    ...createOperationResult(value, movements.length === 0 ? [] : [createEventGroup(
      [...movements.map((movement) => cardMovedEvent({
        movement, cause, method, movementCause: ruleMove ? "rule" : "effect_resolution",
        ...((movement.toObject.zone === "deck" || movement.toObject.zone === "extra_deck") && { disclosure: { type: "public" as const } }),
      })), ...xyzCleanupEvents(cleanups)],
    )]),
    movedCount: movements.length,
    sentCards: movements.flatMap(({ fromObject, toObject }) =>
      toObject.zone === "graveyard" && !fromObject.card.token ? [toObject.card] : []),
  };
}
