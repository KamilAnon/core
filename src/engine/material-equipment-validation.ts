import { isMovementPlacement } from "./effects/continuous-counter-placement.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { ActivationContext, DomainEvent } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";

type Move = Extract<DomainEvent, { readonly type: "card_moved" | "xyz_material_attached" }>;

// settleEquipment appends one release, destruction and rule movement per lost target.
// assertEquipDelta independently binds those releases to the live relations.
export function assertMaterialEquipment(tail: readonly DomainEvent[], materials: readonly Move[], turn: Pick<ActivationContext, "turnPlayerId" | "turnNumber">,
  nextGrave: Map<number, number>, prior: readonly DomainEvent[]) {
  tail = tail.filter(e => !isMovementPlacement(e));
  const releases = tail.filter(e => e.type === "equip_changed");
  // The history may start mid-game. Require exactly the releases evidenced by earlier
  // equip events where available, without guessing any earlier scene.
  const known = new Map<string, Extract<DomainEvent, { type: "equip_changed" }>>();
  for (const e of prior) if (e.type === "equip_changed") known.set(e.source.instanceId, e);
  for (const e of known.values()) {
    if (e.outcome === "equipped" && materials.some(m => isSameCardObject(e.monster, m.fromObject.objectId)) &&
        !releases.some(r => isSameCardObject(r.source, e.source) && isSameCardObject(r.monster, e.monster)))
      throw new Error("Missing material equipment release");
  }
  const expected = { source: "rule", rule: "equip_release", playerId: turn.turnPlayerId, turnNumber: turn.turnNumber };
  if (tail.length !== releases.length * 3 || tail.some(e => !same(e.cause, expected)) ||
      new Set(releases.map(e => e.source.instanceId)).size !== releases.length)
    throw new Error("Unexpected facts alongside materials");
  const moves = tail.slice(2 * releases.length);
  for (const [i, release] of releases.entries()) {
    const previous = known.get(release.source.instanceId);
    if (previous && isSameCardObject(previous.source, release.source) &&
        (previous.outcome !== "equipped" || !isSameCardObject(previous.monster, release.monster)))
      throw new Error("Wrong previous material equipment relation");
    const destroyed = tail[2 * i + 1];
    const move = moves.find(e => e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, release.source));
    if (tail[2 * i] !== release || release.outcome !== "target_lost" ||
        !materials.some(m => m.fromObject.zone === "monster_zone" && m.fromObject.presentation === "face_up" &&
          isSameCardObject(m.fromObject.objectId, release.monster)) ||
        destroyed?.type !== "card_destroyed" || destroyed.reason !== "rule" || !isSameCardObject(destroyed.card, release.source) ||
        move?.type !== "card_moved" || move.method !== "destroy" || move.movementCause !== "rule" ||
        move.fromObject.zone !== "spell_trap_zone" || move.fromObject.presentation !== "face_up" ||
        !same(move.fromObject, { ...destroyed.location, objectId: release.source }) ||
        !same(destroyed.card, { ...move.card, zoneVersion: release.source.zoneVersion }) || move.toObject.zone !== "graveyard" ||
        move.toObject.playerId !== move.card.ownerId || move.toObject.objectId.instanceId !== release.source.instanceId ||
        move.toObject.objectId.zoneVersion !== release.source.zoneVersion + 1)
      throw new Error("Invalid material equipment release");
  }
  for (const move of moves) {
    if (move.type !== "card_moved" || nextGrave.has(move.card.ownerId) && nextGrave.get(move.card.ownerId) !== move.toObject.zoneIndex)
      throw new Error("Invalid material equipment destination");
    nextGrave.set(move.card.ownerId, move.toObject.zoneIndex + 1);
  }
}
