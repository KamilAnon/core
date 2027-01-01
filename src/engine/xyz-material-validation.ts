import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import { monsterSlots } from "../domain/monster-zones.js";
import type { CardInstance, PendingSummon, Players } from "../domain/state.js";
import { domainEventSchema, type DomainEvent, type TimingPoint } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";

type Move = Extract<DomainEvent, { readonly type: "card_moved" }>;
type Material = Extract<DomainEvent, { type: "xyz_material_attached" }>["material"];
type Stack = {
  host: CardObjectId;
  definitionId: number;
  ownerId: number;
  playerId: number;
  zoneIndex: number;
  materials: readonly (Material | CardInstance)[];
};

function stacks(players: Players, pending?: PendingSummon) {
  const result = new Map<string, Stack>();
  for (const player of Object.values(players)) for (const [zoneIndex, host] of monsterSlots(player).entries()) {
    if (host?.xyzMaterials) result.set(host.instanceId, { host: cardObjectIdOf(host),
      definitionId: host.definitionId, ownerId: host.ownerId, playerId: player.id, zoneIndex, materials: host.xyzMaterials });
  }
  if (pending?.method === "xyz_summon") result.set(pending.card.instanceId, {
    ...pending.attachment, definitionId: pending.card.definitionId, ownerId: pending.card.ownerId,
    playerId: pending.card.ownerId, zoneIndex: pending.zoneIndex });
  return result;
}

export function cleanupMatches(event: DomainEvent | undefined, move: Move, material: Material | CardInstance, index: number, stack?: Stack) {
  if (event?.type !== "card_moved" || event.fromObject.zone !== "xyz_material" || event.movementCause !== "rule") return false;
  const { fromObject: from, toObject: to } = event;
  const { properlySummonedBy, ...card } = material;
  domainEventSchema.parse(event);
  return isSameCardObject(from.host, stack?.host ?? move.fromObject.objectId) && from.materialIndex === index &&
    from.playerId === move.fromObject.playerId && from.zoneIndex === (stack?.zoneIndex ?? move.fromObject.zoneIndex) &&
    same({ ...event.card, ...from.objectId }, card) && to.objectId.zoneVersion === card.zoneVersion + 1 &&
    event.properSummonState?.before === properlySummonedBy;
}

function validHostDestination(move: Move, stack: Stack, events: readonly DomainEvent[]) {
  const { toObject: to, cause } = move;
  if (to.zone !== "spell_trap_zone")
    return (to.zone === "graveyard" || to.zone === "banished" || to.zone === "extra_deck") && to.playerId === stack.ownerId;

  // Equipment stays on the field, but the new object no longer hosts materials.
  return move.method === "move" && move.movementCause === "effect_resolution" && to.presentation === "face_up" &&
    "source" in cause && cause.source === "effect_resolution" && to.playerId === cause.activatingPlayerId &&
    events.some(e => e.type === "equip_changed" && e.outcome === "equipped" &&
      isSameCardObject(e.source, to.objectId) && same(e.cause, cause));
}

/** Bind the complete ordered cleanup segment to actual same-group losses, never to a destruction decision. */
export function assertXyzMaterialFlow(points: readonly TimingPoint[], before?: Players, after?: Players,
  prior?: PendingSummon, pending?: PendingSummon) {
  const attached = before ? stacks(before, prior) : new Map<string, Stack>();
  for (const point of points) for (const { events } of point.eventGroups) {
    const expected: { move: Move; stack: Stack }[] = [];
    let start = -1;
    for (const [index, e] of events.entries()) {
      if ("source" in e.cause && e.cause.source === "rule" && e.cause.rule === "xyz_material_cleanup" &&
          (e.type !== "card_moved" || e.fromObject.zone !== "xyz_material"))
        throw new Error("Xyz cleanup cause outside material movement");
      if (e.type === "xyz_material_attached") {
        domainEventSchema.parse(e);
        const stack = attached.get(e.host.instanceId);
        if (stack && !isSameCardObject(stack.host, e.host) || e.materialIndex !== (stack?.materials.length ?? 0))
          throw new Error("Invalid Xyz material sequence");
        attached.set(e.host.instanceId, { host: e.host, definitionId: e.target.definitionId, ownerId: e.target.ownerId,
          playerId: e.fromObject.playerId, zoneIndex: e.zoneIndex, materials: [...stack?.materials ?? [], e.material] });
      }
      if (e.type !== "card_moved") continue;
      if (e.fromObject.zone === "xyz_material") {
        const replacement = e.movementCause === "effect_resolution";
        if (e.movementCause === "effect_cost" || replacement) {
          domainEventSchema.parse(e);
          const from = e.fromObject;
          const stack = attached.get(from.host.instanceId);
          const material = stack?.materials[from.materialIndex];
          // Effect destruction may share a group with other victims and replacements.
          const resolving = replacement && (point.closedBy === "effect_resolution_segment_completed" ||
            point.closedBy === "effect_resolution_completed" || point.closedBy === "action_completed");
          const isolated = events.length === 1 &&
            point.closedBy === (replacement ? "damage_timing_transition_completed" : "effect_activated");
          if (!stack || !material || !(resolving || isolated) ||
              !isSameCardObject(stack.host, from.host) || stack.playerId !== from.playerId || stack.zoneIndex !== from.zoneIndex ||
              !same({ ...e.card, ...from.objectId }, { ...cardObjectIdOf(material), definitionId: material.definitionId, ownerId: material.ownerId }) ||
              e.properSummonState?.before !== material.properlySummonedBy)
            throw new Error("Invalid Xyz material cost");
          stack.materials = stack.materials.filter((_, i) => i !== from.materialIndex);
          if (!stack.materials.length) attached.delete(from.host.instanceId);
          continue;
        }
        if (start < 0) start = index;
        continue;
      }
      const failed = e.fromObject.zone === "extra_deck" && e.method === "destroy" && e.toObject.zone === "graveyard";
      if (e.fromObject.zone !== "monster_zone" && !failed) continue;
      const stack = attached.get(e.card.instanceId);
      if (!stack) continue;
      if (failed) {
        if (!isSameCardObject(stack.host, e.toObject.objectId) || stack.ownerId !== e.toObject.playerId ||
            stack.definitionId !== e.card.definitionId || e.properSummonState)
          throw Error("Invalid negated Xyz departure");
      } else if (!isSameCardObject(stack.host, e.fromObject.objectId) || e.properSummonState?.before !== "xyz_summon" ||
          e.card.definitionId !== stack.definitionId || e.card.ownerId !== stack.ownerId ||
          e.fromObject.playerId !== stack.playerId || e.fromObject.zoneIndex !== stack.zoneIndex ||
          e.toObject.objectId.instanceId !== stack.host.instanceId ||
          e.toObject.objectId.zoneVersion !== stack.host.zoneVersion + 1 ||
          !validHostDestination(e, stack, events))
        throw new Error("Wrong Xyz host departure");
      attached.delete(e.card.instanceId);
      expected.push({ move: e, stack });
    }
    if (!expected.length && start < 0) continue;
    if (start < 1 || !expected.length || events[start - 1]?.type !== "card_moved")
      throw new Error("Orphan or missing Xyz cleanup");
    const next = new Map<number, number>();
    let i = start;
    for (const { move, stack } of expected) {
      if (events.indexOf(move) >= start) throw new Error("Xyz cleanup before host departure");
      for (const [index, material] of stack.materials.entries()) {
        if (!cleanupMatches(events[i++], move, material, index, stack)) throw new Error("Incorrect Xyz material cleanup");
      }
    }
    for (const [index, e] of events.entries()) {
      if (index < start && "source" in e.cause && e.cause.source === "rule" && e.cause.rule === "equip_release")
        throw new Error("Equipment cannot settle before Xyz cleanup");
      if (e.type !== "card_moved") continue;
      if (index >= i && (e.fromObject.zone === "xyz_material" ||
          (e.toObject.zone !== "monster_zone" && !("source" in e.cause && e.cause.source === "rule" && e.cause.rule === "equip_release"))))
        throw new Error("Unexpected movement after Xyz cleanup");
      if (e.toObject.zone === "graveyard") {
        const { playerId, zoneIndex } = e.toObject;
        if (next.has(playerId) && next.get(playerId) !== zoneIndex) throw new Error("Incorrect Xyz group graveyard order");
        next.set(playerId, zoneIndex + 1);
      }
    }
  }
  if (after) {
    const live = stacks(after, pending);
    if (live.size !== attached.size || [...live].some(([id, stack]) => !same(stack, attached.get(id))))
      throw new Error("Xyz materials disagree with their attachment history");
  }
}
