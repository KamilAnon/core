import { assertXyzMaterialFlow } from "./xyz-material-validation.js";
import { currentCards, extraMonsterSlot, monsterSlots } from "../domain/monster-zones.js";
import type { GameState } from "../domain/state.js";
import type { TimingPoint } from "../domain/timeline.js";

function trackedCards(state: GameState) {
  const cards = currentCards(state.players);
  if (state.status === "playing" && state.pendingSummon?.method === "xyz_summon")
    return [...cards, ...state.pendingSummon.attachment.materials];
  if (state.status === "playing" && state.pendingSummon?.method === "pendulum_summon")
    return [...cards, ...state.pendingSummon.members.map(m => m.card)];
  return state.status === "playing" && state.pendingSummon && "handIndex" in state.pendingSummon
    ? [...cards, state.pendingSummon.card] : cards;
}

/** Reconcile movement provenance against this transaction, independent of earlier states. */
export function assertProperSummonDelta(before: GameState, points: readonly TimingPoint[], after: GameState): void {
  const key = (instanceId: string, version: number) => JSON.stringify([instanceId, version]);
  const field = ([0, 1] as const).map(id => monsterSlots(before.players[id])
    .map(c => c && key(c.instanceId, c.zoneVersion)));
  assertXyzMaterialFlow(points, before.players, after.players,
    before.status === "playing" ? before.pendingSummon : undefined, after.status === "playing" ? after.pendingSummon : undefined);
  const tracked = new Map(trackedCards(before).map(c => [key(c.instanceId, c.zoneVersion),
    { ownerId: c.ownerId, definitionId: c.definitionId, provenance: c.properlySummonedBy ?? null }]));
  const tokens = new Set(([0, 1] as const).flatMap(id => monsterSlots(before.players[id])
    .flatMap(c => c?.token ? [c.instanceId] : [])));
  const grave = ([0, 1] as const).map(id => before.players[id].graveyard.map(c => key(c.instanceId, c.zoneVersion)));
  for (const { events } of points.flatMap(point => point.eventGroups)) for (let index = 0; index < events.length; index++) {
    const e = events[index]!;
    if (e.type === "monster_special_summoned" && e.sourceZone === "token") {
      const id = key(e.card.instanceId, e.card.zoneVersion);
      const slots = field[e.playerId]!;
      if (slots[e.zoneIndex] !== null || extraMonsterSlot(e.zoneIndex) || tracked.has(id) ||
          tokens.has(e.card.instanceId) || e.card.zoneVersion !== 0)
        throw Error("Invalid token generation");
      slots[e.zoneIndex] = id;
      tokens.add(e.card.instanceId);
      tracked.set(id, { ownerId: e.card.ownerId, definitionId: e.card.definitionId, provenance: null });
      continue;
    }
    if (e.type === "monster_relocated") {
      const slots = field[e.playerId]!;
      const id = key(e.card.instanceId, e.card.zoneVersion);
      if (slots[e.fromZoneIndex] !== id || slots[e.toZoneIndex] !== null ||
          extraMonsterSlot(e.fromZoneIndex) || extraMonsterSlot(e.toZoneIndex))
        throw Error("Relocation requires the same monster and a free main slot");
      slots[e.fromZoneIndex] = null;
      slots[e.toZoneIndex] = id;
      continue;
    }
    if (e.type === "monster_control_changed") {
      if (e.reason === "exchange") {
        const other = events[++index];
        if (!other || other.type !== "monster_control_changed" || other.reason !== "exchange" ||
            other.playerId === e.playerId) throw Error("Missing simultaneous exchange");
        for (const change of [e, other]) {
          const source = field[change.playerId === 0 ? 1 : 0]!;
          if (source[change.fromZoneIndex] !== key(change.card.instanceId, change.card.zoneVersion))
            throw Error("Invalid exchange source");
          source[change.fromZoneIndex] = null;
        }
        for (const change of [e, other]) {
          const slots = field[change.playerId]!;
          if (slots[change.zoneIndex] !== null || extraMonsterSlot(change.zoneIndex)) throw Error("Invalid exchange destination");
          slots[change.zoneIndex] = key(change.card.instanceId, change.card.zoneVersion);
        }
        continue;
      }
      const original = field[e.playerId === 0 ? 1 : 0]!;
      const next = field[e.playerId]!;
      const id = key(e.card.instanceId, e.card.zoneVersion);
      if (original[e.fromZoneIndex] !== id || next[e.zoneIndex] !== null || extraMonsterSlot(e.zoneIndex))
        throw Error("Control change requires the same monster and a free main slot");
      original[e.fromZoneIndex] = null;
      next[e.zoneIndex] = id;
      continue;
    }
    if (e.type !== "card_moved" && e.type !== "xyz_material_attached") continue;
    const fromKey = key(e.card.instanceId, e.fromObject.objectId.zoneVersion);
    const identity = tracked.get(fromKey);
    if (!identity || identity.ownerId !== e.card.ownerId || identity.definitionId !== e.card.definitionId ||
        e.fromObject.objectId.instanceId !== e.card.instanceId)
      throw new Error("Movement provenance requires its current object");
    const current = identity.provenance;
    const from = e.fromObject;
    if (from.zone === "monster_zone") {
      const slots = field[from.playerId]!;
      if (slots[from.zoneIndex] !== fromKey) throw new Error("Wrong monster leaving its slot");
      slots[from.zoneIndex] = null;
    }
    tracked.delete(fromKey);
    if (e.type === "xyz_material_attached") {
      if ((e.material.properlySummonedBy ?? null) !== current)
        throw new Error("Xyz material must retain its original provenance");
      tracked.set(key(e.material.instanceId, e.material.zoneVersion), identity);
      continue;
    }
    const to = e.toObject;
    if (to.objectId.instanceId !== e.card.instanceId || to.objectId.zoneVersion !== from.objectId.zoneVersion + 1)
      throw new Error("Incorrect movement occurrence");
    if (from.zone === "graveyard" && grave[from.playerId]!.splice(from.zoneIndex, 1)[0] !== fromKey)
      throw new Error("Wrong graveyard source");
    if (tokens.has(e.card.instanceId) !== (to.zone === "disappeared")) throw Error("Wrong token destination");
    if (to.zone === "disappeared") continue;
    if (to.zone === "graveyard") {
      const cards = grave[to.playerId]!;
      if (to.zoneIndex !== cards.length || to.playerId !== identity.ownerId)
        throw new Error("Invalid graveyard destination");
      cards.push(key(e.card.instanceId, to.objectId.zoneVersion));
    }
    if (to.zone === "monster_zone") {
      const slots = field[to.playerId]!;
      if (slots[to.zoneIndex] !== null || extraMonsterSlot(to.zoneIndex) && (
          from.zone !== "extra_deck" || field[to.playerId === 0 ? 1 : 0]![to.zoneIndex] !== null ||
          e.properSummonState?.reason !== "link_summon" && slots.some((c, index) => extraMonsterSlot(index) && c !== null)))
        throw new Error("Unavailable monster slot in movement");
      slots[to.zoneIndex] = key(e.card.instanceId, to.objectId.zoneVersion);
    }
    const fact = e.properSummonState;
    if (((current === "link_summon" || current === "contact_summon" || current === "synchro_summon" || current === "xyz_summon") && (e.toObject.zone === "extra_deck"
        ? fact?.reason !== "returned_to_deck" : fact?.reason !== "carried_across_zone_change")) ||
        ((fact?.reason === "link_summon" || fact?.reason === "contact_summon" || fact?.reason === "synchro_summon" || fact?.reason === "xyz_summon") &&
          (!("inputType" in e.cause) || e.cause.inputType !== fact.reason ||
          e.fromObject.zone !== "extra_deck" || e.fromObject.presentation !== "face_down" ||
          e.movementCause !== "summon_procedure")))
      throw new Error("Invalid Extra Deck procedure provenance change");
    if ((fact?.before ?? null) !== current) throw new Error("Proper summon before fact differs from transaction state");
    tracked.set(key(e.card.instanceId, to.objectId.zoneVersion), { ...identity, provenance: fact?.after ?? null });
  }
  for (const id of [0, 1] as const) {
    const slots = monsterSlots(after.players[id]);
    if (grave[id]!.length !== after.players[id].graveyard.length ||
        after.players[id].graveyard.some((c, index) => grave[id]![index] !== key(c.instanceId, c.zoneVersion)))
      throw new Error("Graveyard order and movement facts disagree");
    if (slots.length !== field[id]!.length ||
        slots.some((c, index) => (c && key(c.instanceId, c.zoneVersion)) !== field[id]![index]))
      throw new Error("Monster slot and movement facts disagree");
  }
  for (const c of trackedCards(after)) {
    const current = tracked.get(key(c.instanceId, c.zoneVersion));
    if (!current || current.provenance !== (c.properlySummonedBy ?? null) ||
        current.definitionId !== c.definitionId || current.ownerId !== c.ownerId)
      throw new Error("Proper summon state and movement facts disagree");
    tracked.delete(key(c.instanceId, c.zoneVersion));
  }
  if (tracked.size) throw new Error("Missing entity after movement");
}
