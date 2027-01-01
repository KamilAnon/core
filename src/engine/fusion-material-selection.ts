import type { CardObjectId } from "../domain/card-object.js";
import type { TimingPointDraft } from "../domain/timeline.js";

// The Fusion and its materials share one selection group. Match the Extra
// Deck object immediately before this landing, even across timing points.
export function selectedFusionMaterials(source: CardObjectId, ...segments: (readonly TimingPointDraft[])[]) {
  for (const points of segments) {
    for (let i = points.length - 1; i >= 0; i--) {
      for (const { events } of points[i]!.eventGroups) {
        const first = events[0];
        if (first?.type === "card_selected" && first.selectionId === 0 && first.location.zone === "extra_deck" &&
            first.card.instanceId === source.instanceId && first.card.zoneVersion + 1 === source.zoneVersion)
          return events.flatMap(event => event.type === "card_selected" && event.selectionId === 1 ? [event] : []);
      }
    }
  }
}

export function handMaterialCount(source: CardObjectId, ...segments: (readonly TimingPointDraft[])[]) {
  return selectedFusionMaterials(source, ...segments)?.filter(event => event.location.zone === "hand").length ?? 0;
}
