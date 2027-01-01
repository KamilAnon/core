import type { RuleContext } from "../rules/context.js";
import { isDestructibleZone, type CardInState } from "../../domain/card-filter.js";
import type { PendingSummon, Players } from "../../domain/state.js";
import {
  routeCardsToOwnersGraveyards,
  type CardSentToGraveyard,
} from "../graveyard.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { cardEventLocation, cardEventReference, combineOperationResults, createEventGroup, createOperationResult } from "../timeline.js";

export function destroyCardsWithEvents(
  players: Players,
  matches: readonly CardInState[],
  cause: EventCause,
  context?: Pick<RuleContext, "cardsById"> | { negatedSummon: PendingSummon["method"] },
  destination?: "graveyard" | "banished",
  substitutions?: ReadonlyMap<string, EventCause>,
): OperationResult<Players> {
  const negatedSummon = context && "negatedSummon" in context ? context.negatedSummon : undefined;
  const ruleDestruction = "inputType" in cause
    ? cause.inputType === "expire_spell" || cause.inputType === "process_standby_maintenance"
    : cause.source === "rule" &&
    (cause.rule === "control_zone_unavailable" || cause.rule === "unique_face_up_name");
  const movementResult = routeCardsToOwnersGraveyards(
    players,
    matches.map((match) => ({
      card: match.card,
      banishDestroyed: destination === "banished" && !substitutions?.has(match.card.instanceId),
      previousControllerId: match.playerId,
      previousZone: negatedSummon === "pendulum_summon" && match.zone === "extra_deck"
        ? match.zone : assertDestructibleZone(match.zone),
      previousZoneIndex: match.zoneIndex,
    })),
    cause,
    { method: "destroy", cause: ruleDestruction ? "rule" : "effect_resolution" },
    context && "cardsById" in context ? context : undefined,
  );
  if (matches.length === 0) return movementResult;
  const destructionResult = createOperationResult(undefined, [createEventGroup(
    matches.map((match) => ({
      type: "card_destroyed",
      cause: substitutions?.get(match.card.instanceId) ?? cause,
      card: cardEventReference(match.card),
      location: cardEventLocation(match),
      ...(negatedSummon && { negatedSummon }),
      reason: ruleDestruction ? "rule" : "effect",
    })),
  )]);
  if (!substitutions?.size) return combineOperationResults(movementResult.value, destructionResult, movementResult);
  const moves = movementResult.eventGroups.map(group => ({ ...group, events: group.events.map(event => {
    const substitute = event.type === "card_moved" && substitutions.get(event.card.instanceId);
    return substitute ? { ...event, cause: substitute } : event;
  }) }));
  return combineOperationResults(movementResult.value, destructionResult, { ...movementResult, eventGroups: moves });
}

function assertDestructibleZone(
  zone: CardInState["zone"],
): CardSentToGraveyard["previousZone"] {
  if (!isDestructibleZone(zone)) {
    throw new Error(`A card in the ${zone} cannot be destroyed`);
  }
  return zone;
}
