import type { CardInstance } from "../../domain/state.js";
import { isSameCardObject } from "../../domain/card-object.js";
import type { EventGroupDraft } from "../../domain/timeline.js";

// Only a declared hand/GY source can follow its own discard payment. A later
// move of the same physical card must never rebind the activation.
export function discardedSource(effect: { readonly resolution: readonly unknown[] }, source: CardInstance, groups?: readonly EventGroupDraft[]) {
  if (!("activationLocations" in effect) || !Array.isArray(effect.activationLocations) ||
      !effect.activationLocations.includes("hand") || !effect.activationLocations.includes("graveyard")) return;
  for (const group of groups ?? []) for (const event of group.events) {
    if (event.type === "card_moved" && event.movementCause === "effect_cost" && event.method === "discard" &&
        event.fromObject.zone === "hand" && event.toObject.zone === "graveyard" &&
        isSameCardObject(source, event.fromObject.objectId)) {
      return { card: { ...source, ...event.toObject.objectId }, zone: "graveyard" as const, zoneIndex: event.toObject.zoneIndex };
    }
  }
}
