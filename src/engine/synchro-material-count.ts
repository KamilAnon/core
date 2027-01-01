import type { CardObjectId } from "../domain/card-object.js";
import type { TimingPointDraft } from "../domain/timeline.js";

// Materials refer to the Extra Deck object immediately before this landing.
// A response window can separate the material point from the success point.
export function findSynchroMaterials(source: CardObjectId, ...segments: (readonly TimingPointDraft[])[]) {
  for (const points of segments) {
    for (let i = points.length - 1; i >= 0; i--) {
      const used = points[i]!.eventGroups[0]?.events[0];
      if (used?.type === "synchro_materials_used" && used.target.instanceId === source.instanceId &&
          used.target.zoneVersion + 1 === source.zoneVersion)
        return used.materials;
    }
  }
}

export function findNonTunerCount(source: CardObjectId, ...segments: (readonly TimingPointDraft[])[]) {
  return findSynchroMaterials(source, ...segments)?.filter(material => !material.tuner).length;
}

export function nonTunerCount(source: CardObjectId, ...segments: (readonly TimingPointDraft[])[]) {
  const count = findNonTunerCount(source, ...segments);
  if (count !== undefined) return count;
  throw new Error("Missing materials for the triggering Synchro Summon");
}
