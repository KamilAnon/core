import type { CardDefinition } from "../../domain/card.js";
import type { CardInstance, PlayerId } from "../../domain/state.js";
import type { DomainEventDraft, EventCause } from "../../domain/timeline.js";
import { cardEventReference } from "../timeline.js";

/** Initial stock is already present in the prepared zone for admission and payment. */
export function activationCounterEvents(definition: CardDefinition, source: CardInstance, playerId: PlayerId,
  zone: "spell_trap_zone" | "field_zone", zoneIndex: number, cause: EventCause): DomainEventDraft[] {
  if (!("activationCounters" in definition) || !definition.activationCounters) return [];
  return Object.entries(definition.activationCounters).map(([counterType, amount]) => ({
    type: "counters_placed", card: cardEventReference(source), cause, playerId, zone, zoneIndex,
    counterType, amount, before: 0, after: amount,
  }));
}
